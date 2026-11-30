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
  referenceImageUrls?: string[];
  seed?: string;
  negativePrompt?: string;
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
