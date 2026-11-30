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
import type { Capability, ProviderAdapter, ProviderHealth } from './types.js';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com';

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

export class SeedanceVideoAdapter extends BaseAdapter {
  readonly adapter = 'seedance';
  readonly capabilities: Capability[] = ['video'];
  readonly credentialEnvVar = 'SEEDANCE_API_KEY';
  readonly generationImplemented = false;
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
