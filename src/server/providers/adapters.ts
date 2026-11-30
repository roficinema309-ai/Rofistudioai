/**
 * Concrete provider adapters.
 *
 * Each adapter owns exactly one upstream API shape. Adding a provider means
 * adding a file here and a row in provider_config - product code never changes.
 *
 * `generationImplemented` is the honest switch: it stays false until a real
 * HTTP call exists for that capability. The registry uses it to report
 * "not_implemented" so no request is ever answered with fabricated media.
 */
import { readProviderSecret } from '../config.js';
import { logger } from '../lib/logger.js';
import type {
  Capability,
  ModelCapabilities,
  ProviderAdapter,
  ProviderHealth,
  VideoGenerationRequest,
} from './types.js';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com';
/** Official BytePlus ModelArk endpoint (international / ap-southeast-1). */
export const SEEDANCE_DEFAULT_BASE = 'https://ark.ap-southeast.bytepluses.com/api/v3';

abstract class BaseAdapter implements ProviderAdapter {
  abstract readonly adapter: string;
  abstract readonly capabilities: Capability[];
  abstract readonly credentialEnvVar: string | null;
  abstract readonly generationImplemented: boolean;
  /** Extra requirements beyond the API key, e.g. a base URL. */
  protected extraRequirements(): string[] {
    return [];
  }

  protected credential(): string | null {
    return this.credentialEnvVar ? (readProviderSecret(this.credentialEnvVar) ?? null) : null;
  }

  isConfigured(): boolean {
    const hasKey = this.credentialEnvVar ? Boolean(this.credential()) : true;
    return hasKey && this.extraRequirements().length === 0;
  }

  missingRequirements(): string[] {
    const missing: string[] = [];
    if (this.credentialEnvVar && !this.credential()) missing.push(this.credentialEnvVar);
    missing.push(...this.extraRequirements());
    return missing;
  }

  async healthCheck(): Promise<ProviderHealth> {
    if (!this.isConfigured()) {
      return { ok: false, detail: `Not configured. Missing: ${this.missingRequirements().join(', ')}.` };
    }
    if (!this.generationImplemented) {
      return { ok: false, detail: 'Credentials present, but the generation call for this provider is not implemented yet.' };
    }
    return { ok: true, detail: 'Credentials present.' };
  }
}

/** Text/analysis only. Deliberately separate from the Veo video models. */
export class GeminiTextAdapter extends BaseAdapter {
  readonly adapter = 'gemini';
  readonly capabilities: Capability[] = ['text'];
  readonly credentialEnvVar = 'GEMINI_API_KEY';
  readonly generationImplemented = true;

  override async healthCheck(): Promise<ProviderHealth> {
    const key = this.credential();
    if (!key) return { ok: false, detail: 'GEMINI_API_KEY is not set.' };
    try {
      const response = await fetch(`${GEMINI_API_BASE}/v1beta/models?pageSize=1`, {
        headers: { 'x-goog-api-key': key },
      });
      if (response.status === 401 || response.status === 403) {
        return { ok: false, detail: 'Gemini rejected the API key.' };
      }
      return { ok: response.ok, detail: response.ok ? 'Gemini API reachable.' : `Gemini returned ${response.status}.` };
    } catch (error) {
      return { ok: false, detail: `Gemini unreachable: ${error instanceof Error ? error.message : 'unknown'}` };
    }
  }

  /** Real generateContent call. Used by the AI Director text stage. */
  async generateText(input: {
    model: string;
    prompt: string;
    systemInstruction?: string;
    temperature?: number;
    maxOutputTokens?: number;
    responseMimeType?: 'text/plain' | 'application/json';
  }): Promise<{ text: string; model: string }> {
    const key = this.credential();
    if (!key) {
      throw Object.assign(new Error('GEMINI_API_KEY is not configured.'), { providerNotConfigured: true });
    }
    const body: Record<string, unknown> = {
      contents: [{ role: 'user', parts: [{ text: input.prompt }] }],
      generationConfig: {
        temperature: input.temperature ?? 0.7,
        maxOutputTokens: input.maxOutputTokens ?? 2048,
        ...(input.responseMimeType ? { responseMimeType: input.responseMimeType } : {}),
      },
    };
    if (input.systemInstruction) {
      body.systemInstruction = { parts: [{ text: input.systemInstruction }] };
    }
    const response = await fetch(`${GEMINI_API_BASE}/v1beta/models/${encodeURIComponent(input.model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      logger.error('provider.gemini_failed', { status: response.status, detail: detail.slice(0, 300) });
      throw Object.assign(new Error(`Gemini returned ${response.status}.`), { providerFailure: true });
    }
    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (payload.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();
    return { text, model: input.model };
  }
}

/** Veo video models live under Gemini's API but are a different model family. */
export class VeoVideoAdapter extends BaseAdapter {
  readonly adapter = 'veo';
  readonly capabilities: Capability[] = ['video'];
  readonly credentialEnvVar = 'GEMINI_API_KEY';
  readonly generationImplemented = false;
}

/**
 * Validate a video request against the capabilities of one specific model
 * version. Pure and exported so it can be tested without a provider call: a
 * request that asks a version for something it does not support is rejected
 * here instead of being silently degraded or billed.
 */
export function validateSeedanceRequest(caps: ModelCapabilities, req: VideoGenerationRequest): string[] {
  const problems: string[] = [];
  const duration = Number(req.durationSeconds);

  if (!req.prompt?.trim() && !req.firstFrameUrl) {
    problems.push('A prompt (or a first frame image) is required.');
  }
  if (!Number.isFinite(duration) || duration <= 0) {
    problems.push('A positive duration in seconds is required.');
  } else {
    if (caps.minDurationSeconds !== null && duration < caps.minDurationSeconds) {
      problems.push(`This model needs at least ${caps.minDurationSeconds}s, got ${duration}s.`);
    }
    if (caps.maxDurationSeconds !== null && duration > caps.maxDurationSeconds) {
      problems.push(`This model allows at most ${caps.maxDurationSeconds}s, got ${duration}s.`);
    }
    if (caps.supportedDurations.length > 0 && !caps.supportedDurations.includes(duration)) {
      problems.push(
        `This model supports ${caps.supportedDurations.join(', ')} seconds, got ${duration}s. Long durations are split into shots.`,
      );
    }
  }

  if (req.resolution && caps.resolutions.length > 0 && !caps.resolutions.includes(req.resolution)) {
    problems.push(`This model supports ${caps.resolutions.join(', ')}, got ${req.resolution}.`);
  }
  if (req.aspectRatio && caps.aspectRatios.length > 0 && !caps.aspectRatios.includes(req.aspectRatio)) {
    problems.push(`This model supports ${caps.aspectRatios.join(', ')}, got ${req.aspectRatio}.`);
  }
  if (req.firstFrameUrl && !caps.supportsImageToVideo) {
    problems.push('This model does not support image-to-video.');
  }
  if (req.lastFrameUrl) {
    if (!caps.supportsFirstLastFrame) problems.push('This model does not support a last frame.');
    if (!req.firstFrameUrl) problems.push('A last frame requires a first frame.');
  }
  if ((req.referenceImageUrls?.length ?? 0) > 0 && !caps.supportsReferenceImages) {
    problems.push('This model does not accept reference images.');
  }
  if ((req.referenceVideoUrls?.length ?? 0) > 0 && !caps.supportsReferenceVideo) {
    problems.push('This model does not accept reference videos.');
  }
  if ((req.referenceAudioUrls?.length ?? 0) > 0 && !caps.supportsReferenceAudio) {
    problems.push('This model does not accept reference audio.');
  }
  if (req.generateAudio && !caps.supportsGenerateAudio) {
    problems.push('This model does not generate audio.');
  }
  if (req.draft && !caps.supportsDraftMode) {
    problems.push('This model does not support draft mode.');
  }
  return problems;
}

export interface SeedanceTaskState {
  taskId: string | null;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'unknown';
  videoUrl: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  raw: unknown;
}

/**
 * Dreamina Seedance family via BytePlus ModelArk.
 *
 * One adapter covers every Seedance version because they share the Ark
 * `contents/generations/tasks` shape; what differs per version is capability,
 * and that is read from model_registry and enforced by validateSeedanceRequest.
 * The credential is read server-side only and never leaves this module.
 */
export class SeedanceVideoAdapter extends BaseAdapter {
  readonly adapter = 'seedance';
  readonly capabilities: Capability[] = ['video'];
  readonly credentialEnvVar = 'SEEDANCE_API_KEY';
  readonly generationImplemented = true;

  /** Public endpoint override; defaults to the official Ark base URL. */
  baseUrl(): string {
    const raw = process.env.SEEDANCE_BASE_URL?.trim();
    const base = raw && /^https:\/\//i.test(raw) ? raw : SEEDANCE_DEFAULT_BASE;
    return base.replace(/\/+$/, '');
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const key = this.credential();
    if (!key) {
      throw Object.assign(new Error('SEEDANCE_API_KEY is not configured.'), { providerNotConfigured: true });
    }
    return fetch(`${this.baseUrl()}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
  }

  override async healthCheck(): Promise<ProviderHealth> {
    if (!this.credential()) return { ok: false, detail: 'SEEDANCE_API_KEY is not set.' };
    try {
      const response = await this.request('/contents/generations/tasks?page_size=1', { method: 'GET' });
      if (response.status === 401 || response.status === 403) {
        return { ok: false, detail: 'ModelArk rejected the API key.' };
      }
      return {
        ok: response.ok,
        detail: response.ok ? 'ModelArk reachable.' : `ModelArk returned ${response.status}.`,
      };
    } catch (error) {
      return { ok: false, detail: `ModelArk unreachable: ${error instanceof Error ? error.message : 'unknown'}` };
    }
  }

  private buildContent(req: VideoGenerationRequest): Record<string, unknown>[] {
    const content: Record<string, unknown>[] = [];
    if (req.prompt?.trim()) content.push({ type: 'text', text: req.prompt.trim() });
    if (req.firstFrameUrl) {
      content.push({ type: 'image_url', image_url: { url: req.firstFrameUrl }, role: 'first_frame' });
    }
    if (req.lastFrameUrl) {
      content.push({ type: 'image_url', image_url: { url: req.lastFrameUrl }, role: 'last_frame' });
    }
    for (const url of req.referenceImageUrls ?? []) {
      content.push({ type: 'image_url', image_url: { url }, role: 'reference_image' });
    }
    for (const url of req.referenceVideoUrls ?? []) {
      content.push({ type: 'video_url', video_url: { url }, role: 'reference_video' });
    }
    for (const url of req.referenceAudioUrls ?? []) {
      content.push({ type: 'audio_url', audio_url: { url }, role: 'reference_audio' });
    }
    return content;
  }

  /** Submit one real generation task. Throws on any provider refusal. */
  async createTask(caps: ModelCapabilities, req: VideoGenerationRequest): Promise<SeedanceTaskState> {
    const problems = validateSeedanceRequest(caps, req);
    if (problems.length > 0) {
      throw Object.assign(new Error(problems.join(' ')), { validation: true });
    }
    const body: Record<string, unknown> = {
      model: caps.modelId,
      content: this.buildContent(req),
      duration: Math.round(Number(req.durationSeconds)),
    };
    if (req.resolution) body.resolution = req.resolution;
    if (req.aspectRatio) body.ratio = req.aspectRatio;
    if (req.seed) body.seed = Number(req.seed) || req.seed;
    if (req.generateAudio) body.generate_audio = true;
    if (req.draft) body.draft = true;

    const response = await this.request('/contents/generations/tasks', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    const text = await response.text().catch(() => '');
    if (!response.ok) {
      logger.error('provider.seedance_failed', { status: response.status, detail: text.slice(0, 300) });
      throw Object.assign(new Error(`ModelArk returned ${response.status}: ${text.slice(0, 300)}`), {
        providerFailure: true,
      });
    }
    const payload = safeJson(text) as { id?: string } | null;
    return {
      taskId: payload?.id ?? null,
      status: 'queued',
      videoUrl: null,
      errorCode: null,
      errorMessage: null,
      raw: payload,
    };
  }

  /** Read one task's real state from ModelArk. */
  async getTask(taskId: string): Promise<SeedanceTaskState> {
    const response = await this.request(`/contents/generations/tasks/${encodeURIComponent(taskId)}`, {
      method: 'GET',
    });
    const text = await response.text().catch(() => '');
    if (!response.ok) {
      throw Object.assign(new Error(`ModelArk returned ${response.status}: ${text.slice(0, 300)}`), {
        providerFailure: true,
      });
    }
    const payload = (safeJson(text) ?? {}) as {
      id?: string;
      status?: string;
      content?: { video_url?: string };
      error?: { code?: string; message?: string };
    };
    const raw = String(payload.status ?? '').toLowerCase();
    const status: SeedanceTaskState['status'] =
      raw === 'succeeded' || raw === 'success'
        ? 'succeeded'
        : raw === 'failed' || raw === 'cancelled' || raw === 'canceled'
          ? 'failed'
          : raw === 'running'
            ? 'running'
            : raw === 'queued' || raw === 'pending'
              ? 'queued'
              : 'unknown';
    return {
      taskId: payload.id ?? taskId,
      status,
      videoUrl: payload.content?.video_url ?? null,
      errorCode: payload.error?.code ?? null,
      errorMessage: payload.error?.message ?? null,
      raw: payload,
    };
  }

  /**
   * Prove one model version really works before it is offered for generation.
   * This submits a single short task at the cheapest supported resolution, so it
   * consumes a small amount of real provider quota - it is owner-triggered only.
   */
  async verifyModel(caps: ModelCapabilities): Promise<{ ok: boolean; detail: string; taskId?: string }> {
    if (!this.credential()) return { ok: false, detail: 'SEEDANCE_API_KEY is not set.' };
    const duration = caps.minDurationSeconds ?? caps.supportedDurations[0] ?? 4;
    const resolution = caps.resolutions[0] ?? '480p';
    try {
      const task = await this.createTask(
        { ...caps, supportedDurations: [], minDurationSeconds: null, maxDurationSeconds: null },
        {
          modelId: caps.modelId,
          prompt: 'Integration test shot: a single red apple on a wooden table, soft cinematic light.',
          durationSeconds: duration,
          aspectRatio: caps.aspectRatios[0] ?? '16:9',
          resolution,
        },
      );
      if (!task.taskId) {
        return { ok: false, detail: 'ModelArk accepted the request but returned no task id.' };
      }
      return {
        ok: true,
        detail: `ModelArk accepted a real test task (${task.taskId}) at ${resolution}, ${duration}s. This consumed a small amount of provider quota.`,
        taskId: task.taskId,
      };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : 'ModelArk verification failed.' };
    }
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export class OpenAIImageAdapter extends BaseAdapter {
  readonly adapter = 'openai_image';
  readonly capabilities: Capability[] = ['image'];
  readonly credentialEnvVar = 'IMAGE_PROVIDER_API_KEY';
  readonly generationImplemented = false;
}

export class OpenAILlmAdapter extends BaseAdapter {
  readonly adapter = 'openai_llm';
  readonly capabilities: Capability[] = ['text'];
  readonly credentialEnvVar = 'LLM_API_KEY';
  readonly generationImplemented = false;
}

export class ElevenLabsVoiceAdapter extends BaseAdapter {
  readonly adapter = 'elevenlabs';
  readonly capabilities: Capability[] = ['audio'];
  readonly credentialEnvVar = 'TTS_PROVIDER_API_KEY';
  readonly generationImplemented = false;
}

const registry: Record<string, ProviderAdapter> = {
  gemini: new GeminiTextAdapter(),
  veo: new VeoVideoAdapter(),
  seedance: new SeedanceVideoAdapter(),
  openai_image: new OpenAIImageAdapter(),
  openai_llm: new OpenAILlmAdapter(),
  elevenlabs: new ElevenLabsVoiceAdapter(),
};

/** Adapter implementations available in this build, keyed by provider_config.adapter. */
export function adapterFor(adapterName: string): ProviderAdapter | null {
  return registry[adapterName] ?? null;
}

export function allAdapters(): ProviderAdapter[] {
  return Object.values(registry);
}

export function geminiAdapter(): GeminiTextAdapter {
  return registry.gemini as GeminiTextAdapter;
}
