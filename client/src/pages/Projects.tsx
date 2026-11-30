import { useState } from 'react';
import { Link } from 'react-router-dom';
import { TopBar } from '../components/Shell.js';
import { Alert, Badge, Card, ErrorAlert, Field, Loading, useAsync } from '../components/ui.js';
import { api, errorMessage } from '../lib/api.js';
import { useDateFormatter, useI18n } from '../lib/i18n.js';
import { pick } from '../lib/shape.js';

interface ProjectRow {
  id: string;
  title: string;
  description: string | null;
  kind: string;
  adCategory: string | null;
  language: string;
  aspectRatio: string;
  targetDurationSeconds: number | null;
  status: string;
  updatedAt: string;
  counts: { episodes: number; scenes: number; shots: number; assets: number };
}

const KINDS = ['film', 'series', 'ad', 'image', 'video', 'audio', 'custom'];
const AD_CATEGORIES = [
  'product', 'luxury', 'cinematic', 'fashion', 'food', 'automotive', 'real_estate',
  'technology', 'corporate', 'social_media', 'storytelling', 'promotional', 'custom',
];
const ASPECTS = ['16:9', '9:16', '1:1', '4:5', '2.39:1'];
const DURATIONS = [8, 15, 30, 45, 60, 90, 120, 180];

export function ProjectsPage() {
  const { t } = useI18n();
  const formatDate = useDateFormatter();
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    title: '',
    description: '',
    kind: 'film',
    adCategory: '',
    language: 'ar',
    aspectRatio: '16:9',
    targetDurationSeconds: 30,
  });

  const { data, error: loadError, loading, reload } = useAsync(async () => {
    const response = await api<{ projects: ProjectRow[] }>('/api/projects?limit=60');
    return response.projects;
  });

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/projects', {
        method: 'POST',
        body: {
          title: form.title.trim(),
          description: form.description.trim() || null,
          kind: form.kind,
          adCategory: form.kind === 'ad' && form.adCategory ? form.adCategory : null,
          language: form.language,
          aspectRatio: form.aspectRatio,
          targetDurationSeconds: Number(form.targetDurationSeconds),
        },
      });
      setShowForm(false);
      setForm({ ...form, title: '', description: '' });
      await reload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar
        title={t('projects.title')}
        actions={
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowForm((value) => !value)}>
            {t('projects.new')}
          </button>
        }
      />
      <div className="content">
        <ErrorAlert error={loadError} />
        {error && <Alert kind="error">{error}</Alert>}

        {showForm && (
          <Card title={t('projects.new')}>
            <form className="stack" onSubmit={create}>
              <Field label={t('common.name')}>
                <input
                  required
                  minLength={2}
                  maxLength={160}
                  value={form.title}
                  onChange={(event) => setForm({ ...form, title: event.target.value })}
                />
              </Field>
              <Field label={t('projects.description')}>
                <textarea
                  maxLength={2000}
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                />
              </Field>
              <div className="form-row">
                <Field label={t('projects.kind')}>
                  <select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value })}>
                    {KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {kind}
                      </option>
                    ))}
                  </select>
                </Field>
                {form.kind === 'ad' && (
                  <Field label={t('projects.adCategory')}>
                    <select
                      value={form.adCategory}
                      onChange={(event) => setForm({ ...form, adCategory: event.target.value })}
                    >
                      <option value="">—</option>
                      {AD_CATEGORIES.map((category) => (
                        <option key={category} value={category}>
                          {category}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <Field label={t('projects.aspectRatio')}>
                  <select
                    value={form.aspectRatio}
                    onChange={(event) => setForm({ ...form, aspectRatio: event.target.value })}
                  >
                    {ASPECTS.map((aspect) => (
                      <option key={aspect} value={aspect}>
                        {aspect}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('projects.targetDuration')}>
                  <select
                    value={form.targetDurationSeconds}
                    onChange={(event) => setForm({ ...form, targetDurationSeconds: Number(event.target.value) })}
                  >
                    {DURATIONS.map((seconds) => (
                      <option key={seconds} value={seconds}>
                        {seconds} {t('common.seconds')}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('projects.language')}>
                  <select value={form.language} onChange={(event) => setForm({ ...form, language: event.target.value })}>
                    <option value="ar">العربية</option>
                    <option value="en">English</option>
                  </select>
                </Field>
              </div>
              <div className="row">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {t('common.create')}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>
                  {t('common.cancel')}
                </button>
              </div>
            </form>
          </Card>
        )}

        {loading && !data ? (
          <Loading label={t('common.loading')} />
        ) : !data || data.length === 0 ? (
          <Card>
            <p className="muted">{t('projects.empty')}</p>
          </Card>
        ) : (
          <div className="grid grid-2">
            {data.map((project) => (
              <Card key={project.id}>
                <div className="spread">
                  <div>
                    <h3 style={{ marginBottom: 4 }}>
                      <Link to={`/projects/${project.id}`}>{project.title}</Link>
                    </h3>
                    <div className="dim">
                      {project.kind}
                      {project.adCategory ? ` · ${project.adCategory}` : ''} · {project.aspectRatio} ·{' '}
                      {project.targetDurationSeconds ?? '—'} {t('common.seconds')}
                    </div>
                  </div>
                  <Badge status={project.status} />
                </div>
                {project.description && <p className="muted" style={{ marginTop: 10 }}>{project.description}</p>}
                <div className="row" style={{ marginTop: 12, gap: 8 }}>
                  <span className="badge">{t('projects.episodes')}: {project.counts?.episodes ?? 0}</span>
                  <span className="badge">{t('projects.scenes')}: {project.counts?.scenes ?? 0}</span>
                  <span className="badge">{t('projects.shots')}: {project.counts?.shots ?? 0}</span>
                  <span className="badge">{t('dashboard.assets')}: {project.counts?.assets ?? 0}</span>
                </div>
                <div className="dim" style={{ marginTop: 10 }}>
                  {formatDate(pick<string>(project as unknown as Record<string, unknown>, 'updatedAt'))}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
