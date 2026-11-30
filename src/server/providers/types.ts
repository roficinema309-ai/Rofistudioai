/**
 * Provider abstraction.
 *
 * Every AI integration is an adapter behind this interface, so Gemini/Veo,
 * Seedance, image, voice and future providers can be added or replaced without
 * touching product code.
 *
 * Honesty rules encoded here:
 *  - `isConfigured()` is derived from server-side credentials only.
 *  - `generationImplemented` is false until a real HTTP integration exists, so
 *    the API and UI can say "not implemented yet" instead of faking output.
 *  - Nothing in this module is ever imported by client code.
 */

export type Capability = 'text' | 'image' | 'video' | 'audio';

export const CAPABILITIES: Capability[] = ['text', 'image', 'video', 'audio'];

export type ProviderStatus = 'not_configured' | 'not_implemented' | 'available' | 'disabled';

/**
 * A model can additionally be 'unverified': the provider is configured and the
 * generation call exists, but this specific model version has not yet been
 * exercised against the live provider. Unverified models are never offered for
 * real generation.
 */
export type ModelStatus = ProviderStatus | 'unverified';

export interface ProviderHealth {
  ok: boolean;
  detail: string;
}

export interface ProviderAdapter {
  /** adapter id stored in provider_config.adapter */
  readonly adapter: string;
  readonly capabilities: Capability[];
  /** environment variable that holds the credential, when env-based */
  readonly credentialEnvVar: string | null;
  /** true once a real generation call is implemented for this adapter */
  readonly generationImplemented: boolean;
  isConfigured(): boolean;
  missingRequirements(): string[];
  healthCheck(): Promise<ProviderHealth>;
}

export interface VideoGenerationRequest {
  prompt: string;
  modelId: string;
  durationSeconds: number;
  aspectRatio: string;
  resolution?: string;
  /** Canonical character/style references passed to omni-reference models. */
  referenceImageUrls?: string[];
  /** First frame of the shot (image-to-video). */
  firstFrameUrl?: string;
  /** Last frame of the shot, only for models that support it. */
  lastFrameUrl?: string;
  referenceVideoUrls?: string[];
  referenceAudioUrls?: string[];
  generateAudio?: boolean;
  draft?: boolean;
  seed?: string;
  negativePrompt?: string;
}

/**
 * Per-version capabilities read from model_registry. Passed to adapters so a
 * request can be validated against what the selected version really supports
 * instead of what the provider family supports in general.
 */
export interface ModelCapabilities {
  modelId: string;
  minDurationSeconds: number | null;
  maxDurationSeconds: number | null;
  supportedDurations: number[];
  resolutions: string[];
  aspectRatios: string[];
  supportsImageToVideo: boolean;
  supportsReferenceImages: boolean;
  supportsFirstLastFrame: boolean;
  supportsReferenceVideo: boolean;
  supportsReferenceAudio: boolean;
  supportsGenerateAudio: boolean;
  supportsEditVideo: boolean;
  supportsExtendVideo: boolean;
  supportsDraftMode: boolean;
}

export interface GenerationResult {
  providerJobId: string | null;
  status: 'submitted' | 'completed';
  /** External URL of the produced media, when the provider returns it directly. */
  assetUrl?: string | null;
  raw?: unknown;
}

export function statusOf(adapter: ProviderAdapter, enabled: boolean): ProviderStatus {
  if (!enabled) return 'disabled';
  if (!adapter.isConfigured()) return 'not_configured';
  if (!adapter.generationImplemented) return 'not_implemented';
  return 'available';
}
