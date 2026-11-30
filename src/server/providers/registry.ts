/**
 * Provider registry: joins the database configuration (provider_config,
 * model_registry) with the compiled adapters so the API can report a truthful
 * availability status for every provider and model.
 */
import { withSystem } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { adapterFor } from './adapters.js';
import { statusOf, type Capability, type ModelCapabilities, type ModelStatus, type ProviderStatus } from './types.js';

export interface ProviderView {
  key: string;
  displayName: string;
  category: string;
  adapter: string;
  capabilities: Capability[];
  enabled: boolean;
  status: ProviderStatus;
  credentialEnvVar: string | null;
  missingRequirements: string[];
  generationImplemented: boolean;
  notes: string | null;
}

export interface ModelView {
  id: string;
  providerKey: string;
  modelId: string;
  displayName: string;
  version: string | null;
  capability: Capability;
  descriptionAr: string | null;
  descriptionEn: string | null;
  docsUrl: string | null;
  creditCost: number;
  enabled: boolean;
  minDurationSeconds: number | null;
  maxDurationSeconds: number | null;
  supportedDurations: number[];
  resolutions: string[];
  aspectRatios: string[];
  frameRate: number | null;
  outputFormats: string[];
  supportsReferenceImages: boolean;
  supportsImageToVideo: boolean;
  supportsFirstLastFrame: boolean;
  supportsReferenceVideo: boolean;
  supportsReferenceAudio: boolean;
  supportsGenerateAudio: boolean;
  supportsEditVideo: boolean;
  supportsExtendVideo: boolean;
  supportsDraftMode: boolean;
  /** true only after a real provider call proved this exact version works. */
  integrationVerified: boolean;
  verifiedAt: string | null;
  status: ModelStatus;
  available: boolean;
}

interface ProviderRow {
  provider_key: string;
  display_name: string;
  category: string;
  adapter: string;
  credential_env_var: string | null;
  is_enabled: boolean;
  notes: string | null;
}

interface ModelRow {
  id: string;
  provider_key: string;
  model_id: string;
  display_name: string;
  version: string | null;
  capability: string;
  description_ar: string | null;
  description_en: string | null;
  docs_url: string | null;
  min_duration_seconds: number | null;
  max_duration_seconds: number | null;
  supported_durations: number[] | null;
  supports_reference_images: boolean;
  supports_image_to_video: boolean;
  supports_first_last_frame: boolean;
  supports_reference_video: boolean;
  supports_reference_audio: boolean;
  supports_generate_audio: boolean;
  supports_edit_video: boolean;
  supports_extend_video: boolean;
  supports_draft_mode: boolean;
  credit_cost: number;
  is_enabled: boolean;
  integration_verified: boolean;
  verified_at: string | null;
  config: Record<string, unknown> | null;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const CATEGORY_CAPABILITIES: Record<string, Capability[]> = {
  llm: ['text'],
  video: ['video'],
  image: ['image'],
  audio: ['audio'],
};

function toProviderView(row: ProviderRow): ProviderView {
  const adapter = adapterFor(row.adapter);
  const capabilities = adapter?.capabilities ?? CATEGORY_CAPABILITIES[row.category] ?? [];
  const status: ProviderStatus = adapter
    ? statusOf(adapter, row.is_enabled)
    : row.is_enabled
      ? 'not_implemented'
      : 'disabled';
  return {
    key: row.provider_key,
    displayName: row.display_name,
    category: row.category,
    adapter: row.adapter,
    capabilities,
    enabled: row.is_enabled,
    status,
    credentialEnvVar: row.credential_env_var,
    missingRequirements: adapter ? adapter.missingRequirements() : [],
    generationImplemented: adapter?.generationImplemented ?? false,
    notes: row.notes,
  };
}

export async function listProviders(): Promise<ProviderView[]> {
  const rows = await withSystem(async (client) => {
    const result = await client.query<ProviderRow>(
      `select provider_key, display_name, category, adapter, credential_env_var, is_enabled, notes
         from provider_config order by category, provider_key`,
    );
    return result.rows;
  });
  return rows.map(toProviderView);
}

export async function getProvider(providerKey: string): Promise<ProviderView | null> {
  const providers = await listProviders();
  return providers.find((provider) => provider.key === providerKey) ?? null;
}

export async function listModels(options: { capability?: Capability; onlyAvailable?: boolean } = {}): Promise<ModelView[]> {
  const [providers, models] = await Promise.all([
    listProviders(),
    withSystem(async (client) => {
      const result = await client.query<ModelRow>(
        `select id, provider_key, model_id, display_name, version, capability,
                description_ar, description_en, docs_url,
                min_duration_seconds, max_duration_seconds, supported_durations,
                supports_reference_images, supports_image_to_video,
                supports_first_last_frame, supports_reference_video, supports_reference_audio,
                supports_generate_audio, supports_edit_video, supports_extend_video, supports_draft_mode,
                credit_cost, is_enabled, integration_verified, verified_at, config
           from model_registry order by capability, provider_key, sort_order, model_id`,
      );
      return result.rows;
    }),
  ]);
  const byKey = new Map(providers.map((provider) => [provider.key, provider]));
  const views = models.map((model) => {
    const provider = byKey.get(model.provider_key);
    const capability = model.capability as Capability;
    const config = (model.config ?? {}) as Record<string, unknown>;
    // A model is only usable when the provider is genuinely ready AND this exact
    // version has been proven against the live provider. Enabling it in the
    // Owner Center is not enough on its own.
    const status: ModelStatus = !model.is_enabled
      ? 'disabled'
      : provider
        ? provider.status === 'available'
          ? model.integration_verified
            ? 'available'
            : 'unverified'
          : provider.status
        : 'not_configured';
    return {
      id: model.id,
      providerKey: model.provider_key,
      modelId: model.model_id,
      displayName: model.display_name,
      version: model.version,
      capability,
      descriptionAr: model.description_ar,
      descriptionEn: model.description_en,
      docsUrl: model.docs_url,
      creditCost: model.credit_cost,
      enabled: model.is_enabled,
      minDurationSeconds: model.min_duration_seconds,
      maxDurationSeconds: model.max_duration_seconds,
      supportedDurations: model.supported_durations ?? [],
      resolutions: stringArray(config.resolutions),
      aspectRatios: stringArray(config.aspect_ratios),
      frameRate: numberOrNull(config.frame_rate),
      outputFormats: stringArray(config.output_formats),
      supportsReferenceImages: model.supports_reference_images,
      supportsImageToVideo: model.supports_image_to_video,
      supportsFirstLastFrame: model.supports_first_last_frame,
      supportsReferenceVideo: model.supports_reference_video,
      supportsReferenceAudio: model.supports_reference_audio,
      supportsGenerateAudio: model.supports_generate_audio,
      supportsEditVideo: model.supports_edit_video,
      supportsExtendVideo: model.supports_extend_video,
      supportsDraftMode: model.supports_draft_mode,
      integrationVerified: model.integration_verified,
      verifiedAt: model.verified_at ? new Date(model.verified_at).toISOString() : null,
      status,
      available: status === 'available',
    } satisfies ModelView;
  });
  return views.filter((model) => {
    if (options.capability && model.capability !== options.capability) return false;
    if (options.onlyAvailable && !model.available) return false;
    return true;
  });
}

export interface GenerationTarget {
  provider: ProviderView;
  model: ModelView;
}

/**
 * Resolve a provider+model pair for a generation request. Throws a precise,
 * honest error when the pair cannot generate right now.
 */
export async function resolveGenerationTarget(input: {
  providerKey: string;
  modelId: string;
  capability: Capability;
}): Promise<GenerationTarget> {
  const provider = await getProvider(input.providerKey);
  if (!provider) {
    throw new AppError(404, 'PROVIDER_NOT_FOUND', 'That provider is not registered.');
  }
  const models = await listModels({ capability: input.capability });
  const model = models.find((entry) => entry.providerKey === input.providerKey && entry.modelId === input.modelId);
  if (!model) {
    throw new AppError(404, 'MODEL_NOT_FOUND', 'That model is not registered for this capability.');
  }
  if (!model.enabled) {
    throw new AppError(409, 'MODEL_DISABLED', 'That model is disabled by the platform owner.');
  }
  if (provider.status === 'disabled') {
    throw new AppError(409, 'PROVIDER_DISABLED', 'That provider is disabled by the platform owner.');
  }
  if (provider.status === 'not_configured') {
    throw new AppError(
      409,
      'PROVIDER_NOT_CONFIGURED',
      `This provider is not configured yet (missing ${provider.missingRequirements.join(', ') || 'credentials'}).`,
    );
  }
  if (provider.status === 'not_implemented') {
    throw new AppError(
      409,
      'PROVIDER_NOT_IMPLEMENTED',
      'This provider is registered but its generation call is not implemented in this build.',
    );
  }
  if (!model.integrationVerified) {
    throw new AppError(
      409,
      'MODEL_UNVERIFIED',
      'This model version has not been verified against the provider yet, so it cannot generate. The platform owner must run its verification test first.',
    );
  }
  return { provider, model };
}

/** Map a resolved model to the capability contract used by provider adapters. */
export function modelCapabilities(model: ModelView): ModelCapabilities {
  return {
    modelId: model.modelId,
    minDurationSeconds: model.minDurationSeconds,
    maxDurationSeconds: model.maxDurationSeconds,
    supportedDurations: model.supportedDurations,
    resolutions: model.resolutions,
    aspectRatios: model.aspectRatios,
    supportsImageToVideo: model.supportsImageToVideo,
    supportsReferenceImages: model.supportsReferenceImages,
    supportsFirstLastFrame: model.supportsFirstLastFrame,
    supportsReferenceVideo: model.supportsReferenceVideo,
    supportsReferenceAudio: model.supportsReferenceAudio,
    supportsGenerateAudio: model.supportsGenerateAudio,
    supportsEditVideo: model.supportsEditVideo,
    supportsExtendVideo: model.supportsExtendVideo,
    supportsDraftMode: model.supportsDraftMode,
  };
}
