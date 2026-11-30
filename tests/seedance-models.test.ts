/**
 * Capability contract tests for the Dreamina Seedance family.
 *
 * These are pure unit tests: they do not call the provider and do not need a
 * database. They assert the rule that makes the model registry trustworthy -
 * a request for something a specific version does not support is rejected
 * instead of being silently degraded, billed, or answered with fake media.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSeedanceRequest } from '../src/server/providers/adapters.js';
import type { ModelCapabilities, VideoGenerationRequest } from '../src/server/providers/types.js';

const lite: ModelCapabilities = {
  modelId: 'seedance-1-0-pro-fast',
  minDurationSeconds: 4,
  maxDurationSeconds: 12,
  supportedDurations: [4, 8, 12],
  resolutions: ['480p', '720p', '1080p'],
  aspectRatios: ['16:9', '9:16', '1:1'],
  supportsImageToVideo: true,
  supportsReferenceImages: false,
  supportsFirstLastFrame: false,
  supportsReferenceVideo: false,
  supportsReferenceAudio: false,
  supportsGenerateAudio: false,
  supportsEditVideo: false,
  supportsExtendVideo: false,
  supportsDraftMode: false,
};

const omni: ModelCapabilities = {
  ...lite,
  modelId: 'dreamina-seedance-2-5',
  minDurationSeconds: 4,
  maxDurationSeconds: 30,
  supportedDurations: [4, 8, 12, 15, 20, 30],
  resolutions: ['480p', '720p', '1080p'],
  aspectRatios: ['16:9', '9:16', '1:1', '4:3', '21:9'],
  supportsReferenceImages: true,
  supportsFirstLastFrame: true,
  supportsReferenceVideo: true,
  supportsReferenceAudio: true,
  supportsGenerateAudio: true,
  supportsDraftMode: true,
};

const request = (patch: Partial<VideoGenerationRequest> = {}): VideoGenerationRequest => ({
  modelId: lite.modelId,
  prompt: 'A cinematic dolly-in on a vintage car at dusk.',
  durationSeconds: 8,
  aspectRatio: '16:9',
  ...patch,
});

test('accepts a supported text-to-video request', () => {
  assert.deepEqual(validateSeedanceRequest(lite, request()), []);
});

test('rejects a duration the specific version does not support', () => {
  const problems = validateSeedanceRequest(lite, request({ durationSeconds: 15 }));
  // Two independent reasons are reported: not in the supported list, and above
  // the version maximum. Both must mention the version's own limits.
  assert.ok(problems.length >= 1);
  assert.ok(problems.some((problem) => /supports 4, 8, 12 seconds/.test(problem)));
  assert.ok(problems.some((problem) => /at most 12s/.test(problem)));
});

test('rejects a request with neither prompt nor first frame', () => {
  const problems = validateSeedanceRequest(lite, request({ prompt: '   ' }));
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /prompt .*required/i);
});

test('rejects a last frame on a version without first/last support', () => {
  const problems = validateSeedanceRequest(
    lite,
    request({ firstFrameUrl: 'https://example.com/a.png', lastFrameUrl: 'https://example.com/b.png' }),
  );
  assert.ok(problems.some((problem) => /last frame/i.test(problem)));
});

test('requires a first frame when a last frame is supplied', () => {
  const problems = validateSeedanceRequest(omni, request({ lastFrameUrl: 'https://example.com/b.png' }));
  assert.ok(problems.some((problem) => /requires a first frame/i.test(problem)));
});

test('rejects reference images, video and audio on a version that lacks them', () => {
  const problems = validateSeedanceRequest(
    lite,
    request({
      referenceImageUrls: ['https://example.com/ref.png'],
      referenceVideoUrls: ['https://example.com/ref.mp4'],
      referenceAudioUrls: ['https://example.com/ref.mp3'],
      generateAudio: true,
      draft: true,
    }),
  );
  assert.equal(problems.length, 5);
});

test('accepts omni-reference input on a version that declares it', () => {
  const problems = validateSeedanceRequest(
    omni,
    request({
      durationSeconds: 15,
      aspectRatio: '21:9',
      resolution: '1080p',
      firstFrameUrl: 'https://example.com/a.png',
      lastFrameUrl: 'https://example.com/b.png',
      referenceImageUrls: ['https://example.com/ref.png'],
      referenceVideoUrls: ['https://example.com/ref.mp4'],
      referenceAudioUrls: ['https://example.com/ref.mp3'],
      generateAudio: true,
      draft: true,
    }),
  );
  assert.deepEqual(problems, []);
});

test('rejects a resolution or aspect ratio outside the version list', () => {
  const problems = validateSeedanceRequest(lite, request({ resolution: '4k', aspectRatio: '2.39:1' }));
  assert.equal(problems.length, 2);
});

test('enforces the minimum duration of a version', () => {
  const problems = validateSeedanceRequest(lite, request({ durationSeconds: 2 }));
  assert.ok(problems.some((problem) => /at least 4s/.test(problem)));
});
