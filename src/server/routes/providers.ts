/**
 * Provider and model catalogue for the studio UI.
 *
 * Only the availability status is exposed - never credentials. A provider is
 * "available" only when its adapter is enabled, its server-side credential is
 * present, and its generation call is actually implemented.
 */
import { Router } from 'express';
import { z } from 'zod';
import { authenticate, handler, requireOwner } from '../http/middleware.js';
import { parse } from '../http/validation.js';
import { adapterFor } from '../providers/adapters.js';
import { getProvider, listModels, listProviders } from '../providers/registry.js';
import { AppError } from '../http/errors.js';
import { CAPABILITIES, type Capability } from '../providers/types.js';

export const providersRouter = Router();
providersRouter.use(authenticate(true));

providersRouter.get(
  '/providers',
  handler(async (_req, res) => {
    const providers = await listProviders();
    res.json({
      providers: providers.map((provider) => ({
        key: provider.key,
        displayName: provider.displayName,
        category: provider.category,
        capabilities: provider.capabilities,
        enabled: provider.enabled,
        status: provider.status,
        generationImplemented: provider.generationImplemented,
        notes: provider.notes,
      })),
    });
  }),
);

providersRouter.get(
  '/models',
  handler(async (req, res) => {
    const filters = parse(
      z.object({
        capability: z.enum(CAPABILITIES as [Capability, ...Capability[]]).optional(),
        onlyAvailable: z.enum(['true', 'false']).optional(),
      }),
      req.query,
      'filters',
    );
    const models = await listModels({
      capability: filters.capability,
      onlyAvailable: filters.onlyAvailable === 'true',
    });
    res.json({ models });
  }),
);

/** Owner-only live credential check against the provider's own API. */
providersRouter.get(
  '/providers/:key/health',
  requireOwner(),
  handler(async (req, res) => {
    const provider = await getProvider(String(req.params.key ?? ''));
    if (!provider) throw new AppError(404, 'PROVIDER_NOT_FOUND', 'That provider is not registered.');
    const adapter = adapterFor(provider.adapter);
    if (!adapter) {
      res.json({ provider: provider.key, status: provider.status, health: { ok: false, detail: 'No adapter compiled for this provider.' } });
      return;
    }
    const health = await adapter.healthCheck();
    res.json({ provider: provider.key, status: provider.status, health });
  }),
);
