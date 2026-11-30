import { useRef, useState } from 'react';
import { TopBar } from '../components/Shell.js';
import { Alert, Badge, Card, ErrorAlert, Field, Loading, useAsync } from '../components/ui.js';
import { api, errorMessage } from '../lib/api.js';
import { useDateFormatter, useI18n } from '../lib/i18n.js';
import { pick } from '../lib/shape.js';

interface AssetRow {
  id: string;
  kind: string;
  source: string;
  mimeType?: string;
  mime_type?: string;
  byteSize?: number;
  byte_size?: number;
  status: string;
  createdAt?: string;
  created_at?: string;
  metadata?: Record<string, unknown>;
}

interface ProjectOption {
  id: string;
  title: string;
}

export function MediaPage() {
  const { t } = useI18n();
  const formatDate = useDateFormatter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [projectId, setProjectId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});

  const assets = useAsync(async () => {
    const [list, projects] = await Promise.all([
      api<{ assets: AssetRow[] }>('/api/assets?limit=60'),
      api<{ projects: ProjectOption[] }>('/api/projects?limit=60'),
    ]);
    return { assets: list.assets, projects: projects.projects };
  });

  const upload = async () => {
    const file = fileInput.current?.files?.[0];
    if (!file) {
      setError(t('media.chooseFile'));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const params = new URLSearchParams({ filename: file.name });
      if (projectId) params.set('projectId', projectId);
      const response = await fetch(`/api/assets/upload?${params.toString()}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': file.type || 'application/octet-stream' },
        body: file,
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: { message?: string; code?: string } }
          | null;
        throw new Error(payload?.error?.message ?? `HTTP ${response.status}`);
      }
      setNotice(t('media.uploaded'));
      if (fileInput.current) fileInput.current.value = '';
      await assets.reload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const openAsset = async (id: string) => {
    setError(null);
    try {
      const response = await api<{ url: string }>(`/api/assets/${id}/url`);
      setUrls((current) => ({ ...current, [id]: response.url }));
      window.open(response.url, '_blank', 'noopener,noreferrer');
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  return (
    <>
      <TopBar title={t('media.title')} actions={<Badge status="info" label={t('media.secureUrls')} />} />
      <div className="content">
        <ErrorAlert error={assets.error} />
        {error && <Alert kind="error">{error}</Alert>}
        {notice && <Alert kind="success">{notice}</Alert>}

        <Card title={t('media.upload')} subtitle={t('media.storageHint')}>
          <div className="form-row">
            <Field label={t('media.file')}>
              <input ref={fileInput} type="file" accept="image/*,video/*,audio/*,application/pdf" />
            </Field>
            <Field label={t('projects.title')}>
              <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
                <option value="">—</option>
                {(assets.data?.projects ?? []).map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.title}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn btn-primary" onClick={() => void upload()} disabled={busy}>
              {t('media.upload')}
            </button>
          </div>
        </Card>

        <Card title={t('media.title')} subtitle={`${assets.data?.assets.length ?? 0}`}>
          {assets.loading && !assets.data ? (
            <Loading label={t('common.loading')} />
          ) : !assets.data || assets.data.assets.length === 0 ? (
            <p className="muted">{t('media.empty')}</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('media.kind')}</th>
                    <th>{t('media.size')}</th>
                    <th>{t('common.status')}</th>
                    <th>{t('common.created')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {assets.data.assets.map((asset) => (
                    <tr key={asset.id}>
                      <td>
                        <div>{asset.kind}</div>
                        <div className="dim mono">{pick<string>(asset as never, 'mimeType')}</div>
                      </td>
                      <td className="dim">{Math.round((pick<number>(asset as never, 'byteSize') ?? 0) / 1024)} KB</td>
                      <td>
                        <Badge status={asset.status} />
                      </td>
                      <td className="dim">{formatDate(pick<string>(asset as never, 'createdAt') ?? '')}</td>
                      <td>
                        <button type="button" className="btn btn-sm" onClick={() => void openAsset(asset.id)}>
                          {t('media.open')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
