import { TopBar } from '../components/Shell.js';
import { Card, ErrorAlert, Loading, Stat, useAsync } from '../components/ui.js';
import { api } from '../lib/api.js';
import { useDateFormatter, useI18n } from '../lib/i18n.js';
import { pick } from '../lib/shape.js';

interface Credits {
  balance: number;
  held: number;
  spent30d: number;
  granted30d: number;
}

interface LedgerEntry {
  id: string;
  kind: string;
  delta: number;
  note: string | null;
  createdAt: string;
}

interface UsageRow {
  kind: string;
  status: string;
  jobs: number;
  credits: number;
}

interface PlanRow {
  id: string;
  key?: string;
  name?: string;
  nameAr?: string;
  monthlyCredits?: number;
  monthly_credits?: number;
  priceCents?: number;
  price_cents?: number;
  currency?: string;
}

interface VideoPlan {
  durationSeconds: number;
  shotCount: number;
  shotDurations: number[];
}

export function CreditsPage() {
  const { t } = useI18n();
  const formatDate = useDateFormatter();

  const { data, error, loading } = useAsync(async () => {
    const [credits, ledger, plans, usage, options] = await Promise.all([
      api<{ credits: Credits }>('/api/credits'),
      api<{ entries: LedgerEntry[] }>('/api/credits/ledger?limit=40'),
      api<{ plans: PlanRow[] }>('/api/plans'),
      api<{ usage: UsageRow[] }>('/api/usage'),
      api<{ plans: VideoPlan[]; policy: { maxShotSeconds: number } }>('/api/video/options'),
    ]);
    return {
      credits: credits.credits,
      entries: ledger.entries,
      plans: plans.plans,
      usage: usage.usage,
      videoPlans: options.plans,
      policy: options.policy,
    };
  });

  return (
    <>
      <TopBar title={t('credits.title')} />
      <div className="content">
        <ErrorAlert error={error} />
        {loading && !data ? (
          <Loading label={t('common.loading')} />
        ) : (
          data && (
            <>
              <div className="grid grid-4">
                <Card>
                  <Stat label={t('credits.balance')} value={data.credits.balance.toLocaleString()} />
                </Card>
                <Card>
                  <Stat label={t('credits.reserved')} value={data.credits.held.toLocaleString()} />
                </Card>
                <Card>
                  <Stat label={t('credits.spent30d')} value={data.credits.spent30d.toLocaleString()} />
                </Card>
                <Card>
                  <Stat label={t('credits.granted30d')} value={data.credits.granted30d.toLocaleString()} />
                </Card>
              </div>

              <div className="grid grid-2">
                <Card title={t('credits.ledger')} subtitle={t('credits.ledgerHint')}>
                  {data.entries.length === 0 ? (
                    <p className="muted">{t('credits.emptyLedger')}</p>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>{t('credits.kind')}</th>
                            <th>{t('credits.delta')}</th>
                            <th>{t('common.created')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.entries.map((entry) => (
                            <tr key={entry.id}>
                              <td>
                                <div>{entry.kind}</div>
                                {entry.note && <div className="dim">{entry.note}</div>}
                              </td>
                              <td className={entry.delta < 0 ? 'neg' : 'pos'}>
                                {entry.delta > 0 ? '+' : ''}
                                {entry.delta}
                              </td>
                              <td className="dim">{formatDate(entry.createdAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>

                <div className="stack">
                  <Card title={t('credits.plans')}>
                    {data.plans.length === 0 ? (
                      <p className="muted">{t('credits.noPlans')}</p>
                    ) : (
                      <ul className="list-reset">
                        {data.plans.map((plan) => (
                          <li className="list-item" key={plan.id}>
                            <div>
                              <div>{plan.nameAr ?? plan.name ?? plan.key ?? plan.id}</div>
                              <div className="dim">
                                {pick<number>(plan as never, 'monthlyCredits') ?? 0} {t('common.credits')}
                              </div>
                            </div>
                            <div className="mono">
                              {((pick<number>(plan as never, 'priceCents') ?? 0) / 100).toFixed(2)}{' '}
                              {pick<string>(plan as never, 'currency') ?? ''}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="dim" style={{ marginTop: 10 }}>
                      {t('credits.billingNote')}
                    </p>
                  </Card>

                  <Card title={t('credits.usage')}>
                    {data.usage.length === 0 ? (
                      <p className="muted">{t('dashboard.noJobs')}</p>
                    ) : (
                      <ul className="list-reset">
                        {data.usage.map((row) => (
                          <li className="list-item" key={`${row.kind}-${row.status}`}>
                            <div>
                              {row.kind} · {row.status}
                            </div>
                            <div className="dim">
                              {row.jobs} · {row.credits} {t('common.credits')}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>

                  <Card title={t('credits.videoPlans')} subtitle={t('studio.shotPlanHint')}>
                    <ul className="list-reset">
                      {data.videoPlans.map((plan) => (
                        <li className="list-item" key={plan.durationSeconds}>
                          <div>
                            {plan.durationSeconds} {t('common.seconds')}
                          </div>
                          <div className="dim">
                            {plan.shotCount} {t('studio.shot')} ({plan.shotDurations.join(' + ')})
                          </div>
                        </li>
                      ))}
                    </ul>
                  </Card>
                </div>
              </div>
            </>
          )
        )}
      </div>
    </>
  );
}
