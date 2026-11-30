import { Link } from 'react-router-dom';
import { TopBar } from '../components/Shell.js';
import { Badge, Card, ErrorAlert, Loading, Stat } from '../components/ui.js';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.js';
import { useI18n, useDateFormatter } from '../lib/i18n.js';
import { num, pick, pickAll } from '../lib/shape.js';
import { useAsync } from '../components/ui.js';

interface Credits {
  balance: number;
  held: number;
  spent30d: number;
  granted30d: number;
}

interface JobRow {
  id: string;
  kind: string;
  status: string;
  providerKey: string;
  modelId: string;
  costCredits: number;
  createdAt: string;
  errorMessage: string | null;
}

interface ProviderRow {
  key: string;
  displayName?: string;
  status: string;
  capabilities?: string[];
}

interface StatusPayload {
  platformName?: string;
  defaultLocale?: string;
  videoPolicy?: { supportedDurations?: number[]; maxShotSeconds?: number };
  providers?: ProviderRow[];
}

export function DashboardPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const formatDate = useDateFormatter();

  const { data, error, loading, reload } = useAsync(async () => {
    const [credits, projects, jobs, status] = await Promise.all([
      api<{ credits: Credits }>('/api/credits'),
      api<{ projects: unknown[] }>('/api/projects?limit=5'),
      api<{ jobs: JobRow[] }>('/api/jobs?limit=5'),
      api<StatusPayload>('/api/status'),
    ]);
    return { credits: credits.credits, projects: projects.projects, jobs: jobs.jobs, status };
  });

  return (
    <>
      <TopBar
        title={t('dashboard.title')}
        actions={
          <button type="button" className="btn btn-sm" onClick={() => void reload()} disabled={loading}>
            {t('common.refresh')}
          </button>
        }
      />
      <div className="content">
        <ErrorAlert error={error} />

        <div>
          <h1>
            {t('dashboard.welcome')}, {user?.displayName}
          </h1>
          <p className="muted">{t('app.tagline')}</p>
        </div>

        {loading && !data ? (
          <Loading label={t('common.loading')} />
        ) : (
          data && (
            <>
              <div className="grid grid-4">
                <Card>
                  <Stat label={t('dashboard.credits')} value={num(data.credits.balance).toLocaleString()} hint={`${t('credits.reserved')}: ${num(data.credits.held)}`} />
                </Card>
                <Card>
                  <Stat label={t('dashboard.projects')} value={num(pickAll(data.projects).length)} />
                </Card>
                <Card>
                  <Stat label={t('dashboard.jobs')} value={num(pickAll(data.jobs).length)} />
                </Card>
                <Card>
                  <Stat
                    label={t('credits.usage')}
                    value={`${num(data.credits.spent30d).toLocaleString()}`}
                    hint={t('common.credits')}
                  />
                </Card>
              </div>

              <div className="grid grid-2">
                <Card title={t('dashboard.recentJobs')} actions={<Link className="btn btn-sm" to="/studio">{t('nav.studio')}</Link>}>
                  {data.jobs.length === 0 ? (
                    <p className="muted">{t('dashboard.noJobs')}</p>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>{t('studio.model')}</th>
                            <th>{t('common.status')}</th>
                            <th>{t('common.created')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.jobs.map((job) => (
                            <tr key={job.id}>
                              <td>
                                <div>{job.modelId}</div>
                                <div className="dim mono">{job.providerKey}</div>
                              </td>
                              <td>
                                <Badge status={job.status} />
                              </td>
                              <td className="dim">{formatDate(job.createdAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>

                <Card title={t('dashboard.providers')} subtitle={t('studio.notConfigured')}>
                  <ul className="list-reset">
                    {(data.status.providers ?? []).map((provider) => (
                      <li className="list-item" key={provider.key}>
                        <div>
                          <div>{provider.displayName ?? provider.key}</div>
                          <div className="dim mono">{provider.key}</div>
                        </div>
                        <Badge status={provider.status} label={t(`status.${provider.status}`)} />
                      </li>
                    ))}
                  </ul>
                  {data.status.videoPolicy?.supportedDurations && (
                    <div style={{ marginTop: 14 }}>
                      <div className="stat-label">{t('dashboard.videoPolicy')}</div>
                      <div className="row" style={{ marginTop: 6 }}>
                        {data.status.videoPolicy.supportedDurations.map((seconds) => (
                          <span className="badge" key={seconds}>
                            {seconds} {t('common.seconds')}
                          </span>
                        ))}
                      </div>
                      <p className="dim" style={{ marginTop: 8 }}>
                        {t('studio.shotPlanHint')}
                      </p>
                    </div>
                  )}
                </Card>
              </div>
            </>
          )
        )}
      </div>
    </>
  );
}
