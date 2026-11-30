/**
 * Owner Center.
 *
 * Every action here hits an owner-only API route that re-checks the role
 * server-side; hiding the page is a convenience, not the security boundary.
 * Nothing here can read a provider credential - only its env-var name and
 * whether the server actually has it.
 */
import { useEffect, useState } from 'react';
import { TopBar } from '../components/Shell.js';
import { Alert, Badge, Card, ErrorAlert, Field, Loading, useAsync } from '../components/ui.js';
import { api, errorMessage } from '../lib/api.js';
import { useI18n, useDateFormatter } from '../lib/i18n.js';
import { pick } from '../lib/shape.js';

type Tab = 'overview' | 'users' | 'providers' | 'models' | 'settings' | 'jobs' | 'audit' | 'plans';
type Row = Record<string, unknown>;

const STATUS_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'muted'> = {
  available: 'ok',
  not_configured: 'warn',
  not_implemented: 'warn',
  disabled: 'muted',
  error: 'bad',
};

export function OwnerPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('overview');

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'overview', label: t('owner.overview') },
    { id: 'users', label: t('owner.users') },
    { id: 'providers', label: t('owner.providers') },
    { id: 'models', label: t('owner.models') },
    { id: 'settings', label: t('owner.settings') },
    { id: 'jobs', label: t('owner.jobs') },
    { id: 'audit', label: t('owner.audit') },
    { id: 'plans', label: t('owner.plans') },
  ];

  return (
    <>
      <TopBar title={t('nav.owner')} subtitle={t('owner.subtitle')} />
      <div className="tabs" role="tablist">
        {tabs.map((item) => (
          <button
            key={item.id}
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? 'tab active' : 'tab'}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {tab === 'overview' && <OverviewTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'providers' && <ProvidersTab />}
      {tab === 'models' && <ModelsTab />}
      {tab === 'settings' && <SettingsTab />}
      {tab === 'jobs' && <JobsTab />}
      {tab === 'audit' && <AuditTab />}
      {tab === 'plans' && <PlansTab />}
    </>
  );
}

function OverviewTab() {
  const { t } = useI18n();
  const state = useAsync(() => api.get<{ overview: Row; providers: Row[]; videoPolicy: Row }>('/owner/overview'), []);

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorAlert message={state.error} />;

  const overview = state.data?.overview ?? {};
  const counts = (pick<Row>(overview, 'counts') ?? {}) as Row;
  const credits = (pick<Row>(overview, 'credits') ?? {}) as Row;
  const failures = (pick<Row[]>(overview, 'recentFailures') ?? []) as Row[];
  const migrations = (pick<Row>(overview, 'migrationsApplied') ?? {}) as Row;

  return (
    <div className="grid">
      <Card title={t('owner.systemHealth')}>
        <div className="kv">
          <span>{t('owner.users')}</span>
          <strong>{String(pick(counts, 'users') ?? 0)}</strong>
        </div>
        <div className="kv">
          <span>{t('owner.owners')}</span>
          <strong>{String(pick(counts, 'owners') ?? 0)}</strong>
        </div>
        <div className="kv">
          <span>{t('nav.projects')}</span>
          <strong>{String(pick(counts, 'projects') ?? 0)}</strong>
        </div>
        <div className="kv">
          <span>{t('owner.jobs')}</span>
          <strong>{String(pick(counts, 'jobs') ?? 0)}</strong>
        </div>
        <div className="kv">
          <span>{t('owner.failedJobs')}</span>
          <strong>{String(pick(counts, 'failed_jobs') ?? pick(counts, 'failedJobs') ?? 0)}</strong>
        </div>
        <div className="kv">
          <span>{t('owner.migrations')}</span>
          <strong>{String(pick(migrations, 'count') ?? 0)}</strong>
        </div>
      </Card>

      <Card title={t('owner.creditsEconomy')}>
        <div className="kv">
          <span>{t('credits.balance')}</span>
          <strong>{String(pick(credits, 'net') ?? 0)}</strong>
        </div>
        <div className="kv">
          <span>{t('credits.spent')}</span>
          <strong>{String(pick(credits, 'consumed') ?? 0)}</strong>
        </div>
      </Card>

      <Card title={t('owner.providers')}>
        {(state.data?.providers ?? []).map((provider) => (
          <div className="kv" key={String(pick(provider, 'key'))}>
            <span>{String(pick(provider, 'displayName') ?? pick(provider, 'key'))}</span>
            <Badge tone={STATUS_TONE[String(pick(provider, 'status'))] ?? 'muted'}>
              {t(`status.${String(pick(provider, 'status'))}`)}
            </Badge>
          </div>
        ))}
      </Card>

      <Card title={t('owner.recentFailures')}>
        {failures.length === 0 ? (
          <p className="muted">{t('common.empty')}</p>
        ) : (
          failures.map((job) => (
            <div className="kv" key={String(pick(job, 'id'))}>
              <span className="mono small">{String(pick(job, 'kind'))}</span>
              <span className="bad">{String(pick(job, 'error_code') ?? pick(job, 'errorCode') ?? '')}</span>
            </div>
          ))
        )}
      </Card>
    </div>
  );
}

function UsersTab() {
  const { t } = useI18n();
  const formatDate = useDateFormatter();
  const state = useAsync(() => api.get<{ users: Row[] }>('/owner/users'), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [grantAmount, setGrantAmount] = useState('100');

  const patch = async (id: string, body: Row) => {
    setBusy(id);
    setMessage(null);
    try {
      await api.patch(`/owner/users/${id}`, body);
      setMessage({ tone: 'ok', text: t('common.saved') });
      state.reload();
    } catch (error) {
      setMessage({ tone: 'bad', text: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const grant = async (id: string) => {
    setBusy(id);
    setMessage(null);
    try {
      await api.post(`/owner/users/${id}/credits`, {
        amount: Number(grantAmount),
        note: 'owner_grant',
      });
      setMessage({ tone: 'ok', text: t('common.saved') });
      state.reload();
    } catch (error) {
      setMessage({ tone: 'bad', text: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorAlert message={state.error} />;

  return (
    <Card title={t('owner.users')} subtitle={t('owner.usersHint')}>
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <div className="field-row">
        <Field label={t('owner.grantAmount')}>
          <input value={grantAmount} onChange={(event) => setGrantAmount(event.target.value)} inputMode="numeric" />
        </Field>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('auth.email')}</th>
              <th>{t('owner.role')}</th>
              <th>{t('owner.status')}</th>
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
                      onChange={(event) => patch(id, { role: event.target.value })}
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
                      onChange={(event) => patch(id, { status: event.target.value })}
                    >
                      <option value="active">active</option>
                      <option value="suspended">suspended</option>
                    </select>
                  </td>
                  <td>{String(pick(user, 'credit_balance') ?? pick(user, 'creditBalance') ?? 0)}</td>
                  <td className="small muted">{formatDate(String(pick(user, 'created_at') ?? ''))}</td>
                  <td>
                    <button className="btn btn-sm" disabled={busy === id} onClick={() => grant(id)}>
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
  const state = useAsync(() => api.get<{ providers: Row[] }>('/owner/providers'), []);
  const [message, setMessage] = useState<string | null>(null);

  const toggle = async (key: string, enabled: boolean) => {
    try {
      await api.patch(`/owner/providers/${key}`, { isEnabled: enabled });
      state.reload();
    } catch (error) {
      setMessage(errorMessage(error));
    }
  };

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorAlert message={state.error} />;

  return (
    <Card title={t('owner.providers')} subtitle={t('owner.providersHint')}>
      {message && <Alert tone="bad">{message}</Alert>}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('owner.provider')}</th>
              <th>{t('owner.category')}</th>
              <th>{t('owner.credential')}</th>
              <th>{t('owner.status')}</th>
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
                    <Badge tone={STATUS_TONE[status] ?? 'muted'}>{t(`status.${status}`)}</Badge>
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(event) => toggle(key, event.target.checked)}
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
  const state = useAsync(() => api.get<{ models: Row[] }>('/owner/models'), []);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);

  const save = async (id: string) => {
    const value = Number(draft[id]);
    if (!Number.isFinite(value) || value < 0) {
      setMessage(t('owner.invalidCost'));
      return;
    }
    try {
      await api.patch(`/owner/models/${id}`, { creditCost: Math.round(value) });
      setMessage(t('common.saved'));
      state.reload();
    } catch (error) {
      setMessage(errorMessage(error));
    }
  };

  const toggle = async (id: string, enabled: boolean) => {
    try {
      await api.patch(`/owner/models/${id}`, { isEnabled: enabled });
      state.reload();
    } catch (error) {
      setMessage(errorMessage(error));
    }
  };

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorAlert message={state.error} />;

  return (
    <Card title={t('owner.models')} subtitle={t('owner.modelsHint')}>
      {message && <Alert tone="info">{message}</Alert>}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('owner.provider')}</th>
              <th>{t('owner.model')}</th>
              <th>{t('owner.capability')}</th>
              <th>{t('owner.status')}</th>
              <th>{t('owner.creditCost')}</th>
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
                  <td className="small muted">{String(pick(model, 'capability'))}</td>
                  <td>
                    <Badge tone={STATUS_TONE[status] ?? 'muted'}>{t(`status.${status}`)}</Badge>
                  </td>
                  <td>
                    <div className="inline">
                      <input
                        className="w-24"
                        inputMode="numeric"
                        value={draft[id] ?? String(cost)}
                        onChange={(event) => setDraft({ ...draft, [id]: event.target.value })}
                        aria-label={`${t('owner.creditCost')} ${id}`}
                      />
                      <button className="btn btn-sm" onClick={() => save(id)}>
                        {t('common.save')}
                      </button>
                    </div>
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={Boolean(pick(model, 'isEnabled') ?? pick(model, 'is_enabled'))}
                      onChange={(event) => toggle(id, event.target.checked)}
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
    () => api.get<{ settings: Row; videoPolicy: Row; knownKeys: string[] }>('/owner/settings'),
    [],
  );
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  useEffect(() => {
    if (!state.data?.settings) return;
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries(state.data.settings)) {
      next[key] = typeof value === 'string' ? value : JSON.stringify(value);
    }
    setDraft(next);
  }, [state.data]);

  const save = async (key: string) => {
    setMessage(null);
    let value: unknown = draft[key];
    try {
      value = JSON.parse(draft[key]);
    } catch {
      value = draft[key];
    }
    try {
      await api.put('/owner/settings', { key, value });
      setMessage({ tone: 'ok', text: t('common.saved') });
      state.reload();
    } catch (error) {
      setMessage({ tone: 'bad', text: errorMessage(error) });
    }
  };

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorAlert message={state.error} />;

  const keys = state.data?.knownKeys ?? Object.keys(state.data?.settings ?? {});

  return (
    <Card title={t('owner.settings')} subtitle={t('owner.settingsHint')}>
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      {keys.map((key) => (
        <div className="field-row" key={key}>
          <Field label={key}>
            <input
              className="mono"
              value={draft[key] ?? ''}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
            />
          </Field>
          <button className="btn btn-sm" onClick={() => save(key)}>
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
  const state = useAsync(() => api.get<{ jobs: Row[] }>('/owner/jobs'), []);

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorAlert message={state.error} />;

  return (
    <Card title={t('owner.jobs')}>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('owner.job')}</th>
              <th>{t('owner.capability')}</th>
              <th>{t('owner.status')}</th>
              <th>{t('owner.credits')}</th>
              <th>{t('owner.created')}</th>
            </tr>
          </thead>
          <tbody>
            {(state.data?.jobs ?? []).map((job) => (
              <tr key={String(pick(job, 'id'))}>
                <td className="mono small">{String(pick(job, 'id')).slice(0, 8)}</td>
                <td className="small">{String(pick(job, 'kind'))}</td>
                <td>
                  <Badge
                    tone={
                      String(pick(job, 'status')) === 'succeeded'
                        ? 'ok'
                        : String(pick(job, 'status')) === 'failed'
                          ? 'bad'
                          : 'muted'
                    }
                  >
                    {String(pick(job, 'status'))}
                  </Badge>
                </td>
                <td>{String(pick(job, 'reserved_credits') ?? pick(job, 'reservedCredits') ?? 0)}</td>
                <td className="small muted">{formatDate(String(pick(job, 'created_at') ?? ''))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function AuditTab() {
  const { t } = useI18n();
  const formatDate = useDateFormatter();
  const state = useAsync(() => api.get<{ logs: Row[] }>('/owner/audit'), []);

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorAlert message={state.error} />;

  return (
    <Card title={t('owner.audit')}>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('owner.action')}</th>
              <th>{t('owner.actor')}</th>
              <th>{t('owner.outcome')}</th>
              <th>{t('owner.created')}</th>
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
  const state = useAsync(() => api.get<{ plans: Row[] }>('/owner/plans'), []);

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorAlert message={state.error} />;

  return (
    <Card title={t('owner.plans')} subtitle={t('owner.plansHint')}>
      <div className="grid">
        {(state.data?.plans ?? []).map((plan) => (
          <div className="plan" key={String(pick(plan, 'id'))}>
            <h4>{String(pick(plan, 'name') ?? pick(plan, 'key'))}</h4>
            <p className="price">
              {String(pick(plan, 'price_cents') ?? pick(plan, 'priceCents') ?? 0)} {String(pick(plan, 'currency') ?? 'USD')}
            </p>
            <div className="kv">
              <span>{t('owner.monthlyCredits')}</span>
              <strong>{String(pick(plan, 'monthly_credits') ?? pick(plan, 'monthlyCredits') ?? 0)}</strong>
            </div>
            <Badge tone={Boolean(pick(plan, 'is_active') ?? pick(plan, 'isActive')) ? 'ok' : 'muted'}>
              {Boolean(pick(plan, 'is_active') ?? pick(plan, 'isActive')) ? t('owner.active') : t('owner.inactive')}
            </Badge>
          </div>
        ))}
      </div>
    </Card>
  );
}
