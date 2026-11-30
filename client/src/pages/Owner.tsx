/**
 * Owner Center.
 *
 * Every action here calls an owner-only API route that re-checks the role
 * server-side; hiding the page is a convenience, never the security boundary.
 * No credential is ever readable here - only the env-var name and whether the
 * server actually has it.
 */
import { useEffect, useState } from 'react';
import { TopBar } from '../components/Shell.js';
import { Alert, Badge, Card, ErrorAlert, Field, Loading, Stat, Tabs, useAsync } from '../components/ui.js';
import { api, errorMessage } from '../lib/api.js';
import { useDateFormatter, useI18n } from '../lib/i18n.js';
import { pick } from '../lib/shape.js';

type Tab = 'overview' | 'users' | 'providers' | 'models' | 'settings' | 'jobs' | 'audit' | 'plans';
type Row = Record<string, unknown>;

const PROVIDER_STATUS = ['available', 'not_configured', 'not_implemented', 'disabled', 'error'];

export function OwnerPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('overview');

  return (
    <>
      <TopBar title={t('owner.title')} subtitle={t('owner.subtitle')} />
      <div className="content">
        <Tabs<Tab>
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'overview', label: t('owner.overview') },
            { id: 'users', label: t('owner.users') },
            { id: 'providers', label: t('owner.providers') },
            { id: 'models', label: t('owner.models') },
            { id: 'settings', label: t('owner.settings') },
            { id: 'jobs', label: t('owner.jobs') },
            { id: 'audit', label: t('owner.audit') },
            { id: 'plans', label: t('owner.plans') },
          ]}
        />
        {tab === 'overview' && <OverviewTab />}
        {tab === 'users' && <UsersTab />}
        {tab === 'providers' && <ProvidersTab />}
        {tab === 'models' && <ModelsTab />}
        {tab === 'settings' && <SettingsTab />}
        {tab === 'jobs' && <JobsTab />}
        {tab === 'audit' && <AuditTab />}
        {tab === 'plans' && <PlansTab />}
      </div>
    </>
  );
}

function statusLabel(t: (key: string) => string, status: string): string {
  return PROVIDER_STATUS.includes(status) ? t(`status.${status}`) : status;
}

function OverviewTab() {
  const { t } = useI18n();
  const state = useAsync(
    () => api<{ overview: Row; providers: Row[]; videoPolicy: Row }>('/api/owner/overview'),
    [],
  );

  if (state.loading) return <Loading label={t('common.loading')} />;
  if (state.error) return <ErrorAlert error={state.error} />;

  const overview = state.data?.overview ?? {};
  const counts = (pick<Row>(overview, 'counts') ?? {}) as Row;
  const credits = (pick<Row>(overview, 'credits') ?? {}) as Row;
  const failures = pick<Row[]>(overview, 'recentFailures') ?? [];
  const migrations = (pick<Row>(overview, 'migrationsApplied') ?? {}) as Row;

  return (
    <>
      <div className="grid grid-4">
        <Stat label={t('owner.users')} value={String(pick(counts, 'users') ?? 0)} />
        <Stat label={t('owner.owners')} value={String(pick(counts, 'owners') ?? 0)} />
        <Stat label={t('nav.projects')} value={String(pick(counts, 'projects') ?? 0)} />
        <Stat label={t('owner.jobs')} value={String(pick(counts, 'jobs') ?? 0)} />
        <Stat label={t('owner.failedJobs')} value={String(pick(counts, 'failed_jobs') ?? 0)} />
        <Stat label={t('owner.migrations')} value={String(pick(migrations, 'count') ?? 0)} />
        <Stat label={t('credits.balance')} value={String(pick(credits, 'net') ?? 0)} />
        <Stat label={t('owner.creditsSpent')} value={String(pick(credits, 'consumed') ?? 0)} />
      </div>

      <div className="grid grid-2">
        <Card title={t('owner.providers')}>
          {(state.data?.providers ?? []).map((provider) => {
            const status = String(pick(provider, 'status') ?? 'disabled');
            return (
              <div className="kv" key={String(pick(provider, 'key'))}>
                <span>{String(pick(provider, 'displayName') ?? pick(provider, 'key'))}</span>
                <Badge status={status} label={statusLabel(t, status)} />
              </div>
            );
          })}
        </Card>

        <Card title={t('owner.recentFailures')}>
          {failures.length === 0 ? (
            <p className="muted">{t('common.none')}</p>
          ) : (
            failures.map((job) => (
              <div className="kv" key={String(pick(job, 'id'))}>
                <span className="mono small">{String(pick(job, 'kind'))}</span>
                <span className="badge badge-danger">
                  {String(pick(job, 'error_code') ?? pick(job, 'errorCode') ?? '')}
                </span>
              </div>
            ))
          )}
        </Card>
      </div>
    </>
  );
}

function UsersTab() {
  const { t } = useI18n();
  const formatDate = useDateFormatter();
  const state = useAsync(() => api<{ users: Row[] }>('/api/owner/users'), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [grantAmount, setGrantAmount] = useState('100');

  const patch = async (id: string, body: Row) => {
    setBusy(id);
    setNotice(null);
    try {
      await api(`/api/owner/users/${id}`, { method: 'PATCH', body });
      setNotice({ kind: 'ok', text: t('common.saved') });
      void state.reload();
    } catch (error) {
      setNotice({ kind: 'error', text: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const grant = async (id: string) => {
    setBusy(id);
    setNotice(null);
    try {
      await api(`/api/owner/users/${id}/credits`, {
        method: 'POST',
        body: { amount: Number(grantAmount), note: 'owner_grant' },
      });
      setNotice({ kind: 'ok', text: t('common.saved') });
      void state.reload();
    } catch (error) {
      setNotice({ kind: 'error', text: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  if (state.loading) return <Loading label={t('common.loading')} />;
  if (state.error) return <ErrorAlert error={state.error} />;

  return (
    <Card title={t('owner.users')} subtitle={t('owner.usersHint')}>
      {notice && <Alert kind={notice.kind}>{notice.text}</Alert>}
      <Field label={t('owner.amount')} hint={t('owner.grantHint')}>
        <input value={grantAmount} onChange={(event) => setGrantAmount(event.target.value)} inputMode="numeric" />
      </Field>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('auth.email')}</th>
              <th>{t('owner.role')}</th>
              <th>{t('common.status')}</th>
              <th>{t('credits.balance')}</th>
              <th>{t('owner.joined')}</th>
              <th>{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {(state.data?.users ?? []).map((user) => {
              const id = String(pick(user, 'id'));
              const role = String(pick(user, 'role') ?? 'user');
              const status = String(pick(user, 'status') ?? 'active');
              return (
                <tr key={id}>
                  <td className="mono small">{String(pick(user, 'email'))}</td>
                  <td>
                    <select
                      value={role}
                      disabled={busy === id}
                      onChange={(event) => void patch(id, { role: event.target.value })}
                    >
                      <option value="user">user</option>
                      <option value="admin">admin</option>
                      <option value="owner">owner</option>
                    </select>
                  </td>
                  <td>
                    <select
                      value={status}
                      disabled={busy === id}
                      onChange={(event) => void patch(id, { status: event.target.value })}
                    >
                      <option value="active">active</option>
                      <option value="suspended">suspended</option>
                    </select>
                  </td>
                  <td>{String(pick(user, 'credit_balance') ?? pick(user, 'creditBalance') ?? 0)}</td>
                  <td className="small muted">{formatDate(String(pick(user, 'created_at') ?? ''))}</td>
                  <td>
                    <button className="btn btn-sm" disabled={busy === id} onClick={() => void grant(id)}>
                      {t('owner.grant')}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function ProvidersTab() {
  const { t } = useI18n();
  const state = useAsync(() => api<{ providers: Row[] }>('/api/owner/providers'), []);
  const [error, setError] = useState<string | null>(null);

  const toggle = async (key: string, enabled: boolean) => {
    setError(null);
    try {
      await api(`/api/owner/providers/${key}`, { method: 'PATCH', body: { isEnabled: enabled } });
      void state.reload();
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  if (state.loading) return <Loading label={t('common.loading')} />;
  if (state.error) return <ErrorAlert error={state.error} />;

  return (
    <Card title={t('owner.providers')} subtitle={t('owner.providersHint')}>
      <ErrorAlert error={error} />
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('owner.provider')}</th>
              <th>{t('owner.category')}</th>
              <th>{t('owner.credential')}</th>
              <th>{t('common.status')}</th>
              <th>{t('owner.enabled')}</th>
            </tr>
          </thead>
          <tbody>
            {(state.data?.providers ?? []).map((provider) => {
              const key = String(pick(provider, 'key') ?? pick(provider, 'providerKey'));
              const status = String(pick(provider, 'status') ?? 'disabled');
              const enabled = Boolean(pick(provider, 'enabled') ?? pick(provider, 'is_enabled'));
              return (
                <tr key={key}>
                  <td>{String(pick(provider, 'displayName') ?? key)}</td>
                  <td className="small muted">{String(pick(provider, 'category') ?? '')}</td>
                  <td className="mono small">{String(pick(provider, 'credential_env_var') ?? '-')}</td>
                  <td>
                    <Badge status={status} label={statusLabel(t, status)} />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(event) => void toggle(key, event.target.checked)}
                      aria-label={`${t('owner.enabled')} ${key}`}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function ModelsTab() {
  const { t } = useI18n();
  const state = useAsync(() => api<{ models: Row[] }>('/api/owner/models'), []);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [verifying, setVerifying] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const saveCost = async (id: string) => {
    const value = Number(draft[id]);
    if (!Number.isFinite(value) || value < 0) {
      setNotice({ kind: 'error', text: t('owner.invalidCost') });
      return;
    }
    setNotice(null);
    try {
      await api(`/api/owner/models/${id}`, { method: 'PATCH', body: { creditCost: Math.round(value) } });
      setNotice({ kind: 'ok', text: t('common.saved') });
      void state.reload();
    } catch (caught) {
      setNotice({ kind: 'error', text: errorMessage(caught) });
    }
  };

  const toggle = async (id: string, enabled: boolean) => {
    setNotice(null);
    try {
      await api(`/api/owner/models/${id}`, { method: 'PATCH', body: { isEnabled: enabled } });
      void state.reload();
    } catch (caught) {
      setNotice({ kind: 'error', text: errorMessage(caught) });
    }
  };

  /**
   * Verification performs one real provider call for this exact model version.
   * Only a successful provider response marks the model available for users.
   */
  const verify = async (id: string) => {
    setVerifying(id);
    setNotice(null);
    try {
      const result = await api<{ ok: boolean; detail: string }>(`/api/owner/models/${id}/verify`, {
        method: 'POST',
      });
      setNotice({ kind: result.ok ? 'ok' : 'error', text: result.detail });
      void state.reload();
    } catch (caught) {
      setNotice({ kind: 'error', text: errorMessage(caught) });
    } finally {
      setVerifying(null);
    }
  };

  const capabilityTags = (model: Row): string => {
    const flags: [string, unknown][] = [
      ['T2V', true],
      ['I2V', pick(model, 'supportsImageToVideo') ?? pick(model, 'supports_image_to_video')],
      ['F/L', pick(model, 'supports_first_last_frame')],
      ['Ref-IMG', pick(model, 'supportsReferenceImages') ?? pick(model, 'supports_reference_images')],
      ['Ref-VID', pick(model, 'supports_reference_video')],
      ['Ref-AUD', pick(model, 'supports_reference_audio')],
      ['AUD', pick(model, 'supports_generate_audio')],
      ['Draft', pick(model, 'supports_draft_mode')],
      ['Edit', pick(model, 'supports_edit_video')],
      ['Extend', pick(model, 'supports_extend_video')],
    ];
    return flags
      .filter(([, value]) => value === true)
      .map(([tag]) => tag)
      .join(' · ');
  };

  if (state.loading) return <Loading label={t('common.loading')} />;
  if (state.error) return <ErrorAlert error={state.error} />;

  return (
    <Card title={t('owner.models')} subtitle={t('owner.modelsHint')}>
      {notice && <Alert kind={notice.kind}>{notice.text}</Alert>}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('owner.provider')}</th>
              <th>{t('owner.model')}</th>
              <th>{t('owner.version')}</th>
              <th>{t('owner.capability')}</th>
              <th>{t('owner.capabilities')}</th>
              <th>{t('common.status')}</th>
              <th>{t('owner.creditCost')}</th>
              <th>{t('owner.verify')}</th>
              <th>{t('owner.enabled')}</th>
            </tr>
          </thead>
          <tbody>
            {(state.data?.models ?? []).map((model) => {
              const id = String(pick(model, 'id'));
              const status = String(pick(model, 'status') ?? 'disabled');
              const cost = Number(pick(model, 'creditCost') ?? pick(model, 'credit_cost') ?? 0);
              return (
                <tr key={id}>
                  <td className="small">{String(pick(model, 'providerKey') ?? pick(model, 'provider_key'))}</td>
                  <td className="mono small">{String(pick(model, 'modelId') ?? pick(model, 'model_id'))}</td>
                  <td className="small">{String(pick(model, 'version') ?? '—')}</td>
                  <td className="small muted">{String(pick(model, 'capability'))}</td>
                  <td className="small mono">{capabilityTags(model)}</td>
                  <td>
                    <Badge status={status} label={statusLabel(t, status)} />
                  </td>
                  <td>
                    <div className="row">
                      <input
                        inputMode="numeric"
                        value={draft[id] ?? String(cost)}
                        onChange={(event) => setDraft({ ...draft, [id]: event.target.value })}
                        aria-label={`${t('owner.creditCost')} ${id}`}
                      />
                      <button className="btn btn-sm" type="button" onClick={() => void saveCost(id)}>
                        {t('common.save')}
                      </button>
                    </div>
                  </td>
                  <td>
                    <button
                      className="btn btn-sm"
                      type="button"
                      disabled={verifying === id}
                      onClick={() => void verify(id)}
                    >
                      {verifying === id ? t('owner.verifying') : t('owner.verify')}
                    </button>
                    <div className="dim small">
                      {Boolean(pick(model, 'integrationVerified') ?? pick(model, 'integration_verified'))
                        ? t('owner.verified')
                        : t('owner.notVerified')}
                    </div>
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={Boolean(pick(model, 'isEnabled') ?? pick(model, 'is_enabled'))}
                      onChange={(event) => void toggle(id, event.target.checked)}
                      aria-label={`${t('owner.enabled')} ${id}`}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function SettingsTab() {
  const { t } = useI18n();
  const state = useAsync(
    () => api<{ settings: Row; videoPolicy: Row; knownKeys: string[] }>('/api/owner/settings'),
    [],
  );
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const settings = state.data?.settings;
    if (!settings) return;
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries(settings)) {
      next[key] = typeof value === 'string' ? value : JSON.stringify(value);
    }
    setDraft(next);
  }, [state.data]);

  const save = async (key: string) => {
    setNotice(null);
    const raw = draft[key] ?? '';
    let value: unknown = raw;
    try {
      value = JSON.parse(raw);
    } catch {
      value = raw;
    }
    try {
      await api('/api/owner/settings', { method: 'PUT', body: { key, value } });
      setNotice({ kind: 'ok', text: t('common.saved') });
      void state.reload();
    } catch (caught) {
      setNotice({ kind: 'error', text: errorMessage(caught) });
    }
  };

  if (state.loading) return <Loading label={t('common.loading')} />;
  if (state.error) return <ErrorAlert error={state.error} />;

  const keys = state.data?.knownKeys ?? Object.keys(state.data?.settings ?? {});

  return (
    <Card title={t('owner.settings')} subtitle={t('owner.settingsHint')}>
      {notice && <Alert kind={notice.kind}>{notice.text}</Alert>}
      {keys.map((key) => (
        <div className="form-row" key={key}>
          <Field label={key}>
            <input
              className="mono"
              value={draft[key] ?? ''}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
            />
          </Field>
          <button className="btn btn-sm" type="button" onClick={() => void save(key)}>
            {t('common.save')}
          </button>
        </div>
      ))}
    </Card>
  );
}

function JobsTab() {
  const { t } = useI18n();
  const formatDate = useDateFormatter();
  const state = useAsync(() => api<{ jobs: Row[] }>('/api/owner/jobs'), []);

  if (state.loading) return <Loading label={t('common.loading')} />;
  if (state.error) return <ErrorAlert error={state.error} />;

  return (
    <Card title={t('owner.jobs')}>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('owner.job')}</th>
              <th>{t('owner.capability')}</th>
              <th>{t('common.status')}</th>
              <th>{t('owner.credits')}</th>
              <th>{t('owner.created')}</th>
            </tr>
          </thead>
          <tbody>
            {(state.data?.jobs ?? []).map((job) => {
              const status = String(pick(job, 'status'));
              return (
                <tr key={String(pick(job, 'id'))}>
                  <td className="mono small">{String(pick(job, 'id')).slice(0, 8)}</td>
                  <td className="small">{String(pick(job, 'kind'))}</td>
                  <td>
                    <Badge status={status} label={status} />
                  </td>
                  <td>{String(pick(job, 'reserved_credits') ?? pick(job, 'reservedCredits') ?? 0)}</td>
                  <td className="small muted">{formatDate(String(pick(job, 'created_at') ?? ''))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function AuditTab() {
  const { t } = useI18n();
  const formatDate = useDateFormatter();
  const state = useAsync(() => api<{ logs: Row[] }>('/api/owner/audit'), []);

  if (state.loading) return <Loading label={t('common.loading')} />;
  if (state.error) return <ErrorAlert error={state.error} />;

  return (
    <Card title={t('owner.audit')}>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('owner.action')}</th>
              <th>{t('owner.actor')}</th>
              <th>{t('owner.outcome')}</th>
              <th>{t('owner.when')}</th>
            </tr>
          </thead>
          <tbody>
            {(state.data?.logs ?? []).map((log) => (
              <tr key={String(pick(log, 'id'))}>
                <td className="mono small">{String(pick(log, 'action'))}</td>
                <td className="small muted">{String(pick(log, 'actor_role') ?? '-')}</td>
                <td className="small">{String(pick(log, 'outcome') ?? '')}</td>
                <td className="small muted">{formatDate(String(pick(log, 'created_at') ?? ''))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function PlansTab() {
  const { t } = useI18n();
  const state = useAsync(() => api<{ plans: Row[] }>('/api/owner/plans'), []);

  if (state.loading) return <Loading label={t('common.loading')} />;
  if (state.error) return <ErrorAlert error={state.error} />;

  return (
    <Card title={t('owner.plans')} subtitle={t('owner.plansHint')}>
      <div className="grid grid-3">
        {(state.data?.plans ?? []).map((plan) => {
          const active = Boolean(pick(plan, 'is_active') ?? pick(plan, 'isActive'));
          return (
            <div className="plan" key={String(pick(plan, 'id'))}>
              <h4>{String(pick(plan, 'name') ?? pick(plan, 'key'))}</h4>
              <p className="price">
                {String(pick(plan, 'price_cents') ?? pick(plan, 'priceCents') ?? 0)}{' '}
                {String(pick(plan, 'currency') ?? 'USD')}
              </p>
              <div className="kv">
                <span>{t('owner.monthlyCredits')}</span>
                <strong>{String(pick(plan, 'monthly_credits') ?? pick(plan, 'monthlyCredits') ?? 0)}</strong>
              </div>
              <Badge status={active ? 'active' : 'disabled'} label={active ? t('owner.active') : t('owner.inactive')} />
            </div>
          );
        })}
      </div>
    </Card>
  );
}
