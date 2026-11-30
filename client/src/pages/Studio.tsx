import { useEffect, useMemo, useState } from 'react';
import { TopBar } from '../components/Shell.js';
import { Alert, Badge, Card, ErrorAlert, Field, Loading, useAsync } from '../components/ui.js';
import { api, errorMessage } from '../lib/api.js';
import { useI18n, useDateFormatter } from '../lib/i18n.js';
import { pick } from '../lib/shape.js';

type Capability = 'text' | 'image' | 'video' | 'audio';

interface ModelRow {
  id: string;
  providerKey?: string;
  provider_key?: string;
  modelId?: string;
  model_id?: string;
  capability: string;
  displayName?: string;
  version?: string | null;
  creditCost?: number;
  credit_cost?: number;
  status: string;
  supportedDurations?: number[];
  supported_durations?: number[];
  maxDurationSeconds?: number;
  max_duration_seconds?: number;
  minDurationSeconds?: number;
  resolutions?: string[];
  aspectRatios?: string[];
  integrationVerified?: boolean;
  available?: boolean;
  supportsImageToVideo?: boolean;
  supportsReferenceImages?: boolean;
  supportsFirstLastFrame?: boolean;
  supportsReferenceVideo?: boolean;
  supportsReferenceAudio?: boolean;
  supportsGenerateAudio?: boolean;
  supportsDraftMode?: boolean;
  supportsEditVideo?: boolean;
  supportsExtendVideo?: boolean;
}

/** Human-readable capability tags for the selected model version. */
function modelCapabilityTags(model: ModelRow | undefined): string[] {
  if (!model) return [];
  const tags: string[] = ['T2V'];
  if (pick(model, 'supportsImageToVideo')) tags.push('I2V');
  if (pick(model, 'supportsFirstLastFrame')) tags.push('First/Last');
  if (pick(model, 'supportsReferenceImages')) tags.push('Ref-IMG');
  if (pick(model, 'supportsReferenceVideo')) tags.push('Ref-VID');
  if (pick(model, 'supportsReferenceAudio')) tags.push('Ref-AUD');
  if (pick(model, 'supportsGenerateAudio')) tags.push('Audio');
  if (pick(model, 'supportsDraftMode')) tags.push('Draft');
  if (pick(model, 'supportsEditVideo')) tags.push('Edit');
  if (pick(model, 'supportsExtendVideo')) tags.push('Extend');
  return tags;
}

interface VideoPlan {
  durationSeconds: number;
  shotCount: number;
  shotDurations: number[];
}

interface JobRow {
  id: string;
  kind: string;
  status: string;
  providerKey: string;
  modelId: string;
  costCredits: number;
  createdAt: string;
  errorCode: string | null;
  errorMessage: string | null;
}

const TABS: { key: Capability; label: string }[] = [
  { key: 'video', label: 'nav.studio' },
  { key: 'image', label: 'studio.image' },
  { key: 'audio', label: 'studio.audio' },
  { key: 'text', label: 'studio.text' },
];

export function StudioPage() {
  const { t } = useI18n();
  const formatDate = useDateFormatter();
  const [capability, setCapability] = useState<Capability>('video');
  const [providerKey, setProviderKey] = useState('');
  const [modelId, setModelId] = useState('');
  const [duration, setDuration] = useState(8);
  const [aspectRatio, setAspectRatio] = useState('16:9');
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const catalog = useAsync(async () => {
    const [models, options] = await Promise.all([
      api<{ models: ModelRow[] }>('/api/models'),
      api<{ plans: VideoPlan[]; policy: { supportedDurations: number[]; maxShotSeconds: number } }>('/api/video/options'),
    ]);
    return { models: models.models, plans: options.plans, policy: options.policy };
  });

  const jobs = useAsync(async () => {
    const response = await api<{ jobs: JobRow[] }>('/api/jobs?limit=12');
    return response.jobs;
  });

  const capabilityModels = useMemo(() => {
    const all = catalog.data?.models ?? [];
    return all.filter((model) => model.capability === capability);
  }, [catalog.data, capability]);

  const selectedModel = capabilityModels.find((model) => model.modelId === modelId);

  useEffect(() => {
    const first = capabilityModels[0];
    if (!first) {
      setProviderKey('');
      setModelId('');
      return;
    }
    const stillListed = capabilityModels.some((model) => model.modelId === modelId);
    if (!stillListed) {
      setProviderKey(String(pick(first, 'providerKey') ?? ''));
      setModelId(String(pick(first, 'modelId') ?? ''));
    }
  }, [capabilityModels, modelId]);

  const durations = useMemo(() => {
    const fromModel = (pick<number[]>(selectedModel as never, 'supportedDurations') ?? []).filter(Boolean);
    if (fromModel.length > 0) return fromModel;
    return catalog.data?.policy.supportedDurations ?? [8, 15, 30, 45, 60];
  }, [selectedModel, catalog.data]);

  const shotPlan = catalog.data?.plans.find((plan) => plan.durationSeconds === duration);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await api<{ job: JobRow }>('/api/jobs', {
        method: 'POST',
        body: {
          kind: capability,
          providerKey,
          modelId,
          input: {
            prompt: prompt.trim(),
            aspectRatio,
            ...(capability === 'video' ? { durationSeconds: duration } : {}),
          },
        },
      });
      setNotice(t('studio.queued').replace('{id}', response.job.id.slice(0, 8)));
      setPrompt('');
      await jobs.reload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar
        title={t('nav.studio')}
        actions={
          <button type="button" className="btn btn-sm" onClick={() => void jobs.reload()}>
            {t('common.refresh')}
          </button>
        }
      />
      <div className="content">
        <ErrorAlert error={catalog.error} />
        <ErrorAlert error={jobs.error} />
        {error && <Alert kind="error">{error}</Alert>}
        {notice && <Alert kind="ok">{notice}</Alert>}

        <div className="tabs">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`tab ${capability === tab.key ? 'is-active' : ''}`}
              onClick={() => setCapability(tab.key)}
            >
              {tab.key === 'video' ? t('studio.video') : tab.key === 'image' ? t('studio.image') : tab.key === 'audio' ? t('studio.audio') : t('studio.text')}
            </button>
          ))}
        </div>

        <div className="grid grid-2">
          <Card title={t('studio.newJob')} subtitle={t('studio.notConfigured')}>
            <form className="stack" onSubmit={submit}>
              <Field label={t('studio.model')} hint={t('studio.availabilityHint')}>
                <select
                  value={modelId}
                  onChange={(event) => {
                    const next = capabilityModels.find((model) => model.modelId === event.target.value);
                    setModelId(event.target.value);
                    setProviderKey(String(pick(next as never, 'providerKey') ?? ''));
                  }}
                >
                  {capabilityModels.length === 0 && <option value="">{t('studio.noModels')}</option>}
                  {capabilityModels.map((model) => (
                    <option key={model.id} value={String(pick(model, 'modelId'))}>
                      {String(pick(model, 'displayName') ?? pick(model, 'modelId'))} — {t(`status.${model.status}`)}
                    </option>
                  ))}
                </select>
              </Field>

              {selectedModel && (
                <div className="stack">
                  <div className="row">
                    <Badge status={selectedModel.status} label={t(`status.${selectedModel.status}`)} />
                    <span className="badge">
                      {t('studio.cost')}: {pick<number>(selectedModel as never, 'creditCost') ?? 0}
                    </span>
                    <span className="badge mono">{String(pick(selectedModel, 'providerKey'))}</span>
                    {pick<string>(selectedModel as never, 'version') && (
                      <span className="badge">
                        {t('owner.version')} {String(pick(selectedModel, 'version'))}
                      </span>
                    )}
                  </div>
                  <div className="row">
                    <span className="dim small">{t('studio.capabilities')}:</span>
                    {modelCapabilityTags(selectedModel).map((tag) => (
                      <span key={tag} className="badge mono small">
                        {tag}
                      </span>
                    ))}
                  </div>
                  <div className="row">
                    <span className="dim small">{t('studio.resolutions')}:</span>
                    <span className="small mono">
                      {(pick<string[]>(selectedModel as never, 'resolutions') ?? []).join(' · ') || t('common.none')}
                    </span>
                    <span className="dim small">{t('projects.aspectRatio')}:</span>
                    <span className="small mono">
                      {(pick<string[]>(selectedModel as never, 'aspectRatios') ?? []).join(' · ') || t('common.none')}
                    </span>
                  </div>
                  {selectedModel.status !== 'available' && (
                    <div className="note">{t('studio.unverifiedHint')}</div>
                  )}
                </div>
              )}

              {capability === 'video' && (
                <>
                  <div className="form-row">
                    <Field label={t('studio.duration')}>
                      <select value={duration} onChange={(event) => setDuration(Number(event.target.value))}>
                        {durations.map((seconds) => (
                          <option key={seconds} value={seconds}>
                            {seconds} {t('common.seconds')}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label={t('projects.aspectRatio')}>
                      <select value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value)}>
                        {(selectedModel && (pick<string[]>(selectedModel as never, 'aspectRatios') ?? []).length > 0
                          ? (pick<string[]>(selectedModel as never, 'aspectRatios') ?? [])
                          : ['16:9', '9:16', '1:1', '4:5', '21:9']
                        ).map((aspect) => (
                          <option key={aspect} value={aspect}>
                            {aspect}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  {shotPlan && (
                    <div className="note">
                      <strong>{t('studio.shotPlan')}:</strong> {shotPlan.shotCount} × {t('studio.shot')} (
                      {shotPlan.shotDurations.join(' + ')} {t('common.seconds')})
                      <div className="dim">{t('studio.shotPlanHint')}</div>
                    </div>
                  )}
                </>
              )}

              <Field label={t('studio.prompt')}>
                <textarea
                  required
                  minLength={3}
                  maxLength={8000}
                  rows={6}
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                />
              </Field>

              <button
                type="submit"
                className="btn btn-primary"
                disabled={busy || !modelId || selectedModel?.status !== 'available' || prompt.trim().length < 3}
              >
                {t('studio.submit')}
              </button>
            </form>
          </Card>

          <Card title={t('dashboard.recentJobs')}>
            {jobs.loading && !jobs.data ? (
              <Loading label={t('common.loading')} />
            ) : !jobs.data || jobs.data.length === 0 ? (
              <p className="muted">{t('dashboard.noJobs')}</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{t('studio.model')}</th>
                      <th>{t('common.status')}</th>
                      <th>{t('common.credits')}</th>
                      <th>{t('common.created')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobs.data.map((job) => (
                      <tr key={job.id}>
                        <td>
                          <div>{job.modelId}</div>
                          <div className="dim mono">{job.providerKey}</div>
                          {job.errorCode && <div className="dim mono">{job.errorCode}</div>}
                        </td>
                        <td>
                          <Badge status={job.status} />
                        </td>
                        <td>{job.costCredits}</td>
                        <td className="dim">{formatDate(job.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
