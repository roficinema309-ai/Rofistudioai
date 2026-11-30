import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { TopBar } from '../components/Shell.js';
import { Alert, Badge, Card, ErrorAlert, Field, Loading, useAsync } from '../components/ui.js';
import { api, errorMessage } from '../lib/api.js';
import { useI18n } from '../lib/i18n.js';
import { pick } from '../lib/shape.js';

type Row = Record<string, unknown>;

const SHOT_STATUSES = ['draft', 'storyboarded', 'queued', 'generating', 'ready', 'failed', 'approved'];

export function ProjectDetailPage() {
  const { id = '' } = useParams();
  const { t } = useI18n();
  const [tab, setTab] = useState<'structure' | 'shots' | 'storyboard'>('structure');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [episode, setEpisode] = useState({ title: '', synopsis: '' });
  const [scene, setScene] = useState({ title: '', episodeId: '', location: '', timeOfDay: '', visualDirection: '' });
  const [shot, setShot] = useState({
    sceneId: '',
    description: '',
    cameraAngle: '',
    cameraMovement: '',
    lens: '',
    durationSeconds: 8,
    dialogue: '',
  });
  const [storyboardTitle, setStoryboardTitle] = useState('');

  const { data, error: loadError, loading, reload } = useAsync(async () => {
    const [project, episodes, scenes, shots, storyboards] = await Promise.all([
      api<{ project: Row }>(`/api/projects/${id}`),
      api<{ episodes: Row[] }>(`/api/projects/${id}/episodes`),
      api<{ scenes: Row[] }>(`/api/projects/${id}/scenes`),
      api<{ shots: Row[] }>(`/api/projects/${id}/shots`),
      api<{ storyboards: Row[] }>(`/api/projects/${id}/storyboards`),
    ]);
    return {
      project: project.project,
      episodes: episodes.episodes,
      scenes: scenes.scenes,
      shots: shots.shots,
      storyboards: storyboards.storyboards ?? [],
    };
  });

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await reload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const addEpisode = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api(`/api/projects/${id}/episodes`, {
        method: 'POST',
        body: { title: episode.title.trim(), synopsis: episode.synopsis.trim() || null },
      });
      setEpisode({ title: '', synopsis: '' });
    });
  };

  const addScene = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api(`/api/projects/${id}/scenes`, {
        method: 'POST',
        body: {
          title: scene.title.trim(),
          episodeId: scene.episodeId || null,
          location: scene.location.trim() || null,
          timeOfDay: scene.timeOfDay.trim() || null,
          visualDirection: scene.visualDirection.trim() || null,
        },
      });
      setScene({ title: '', episodeId: '', location: '', timeOfDay: '', visualDirection: '' });
    });
  };

  const addShot = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api(`/api/projects/${id}/shots`, {
        method: 'POST',
        body: {
          sceneId: shot.sceneId || null,
          description: shot.description.trim() || null,
          cameraAngle: shot.cameraAngle.trim() || null,
          cameraMovement: shot.cameraMovement.trim() || null,
          lens: shot.lens.trim() || null,
          durationSeconds: Number(shot.durationSeconds),
          dialogue: shot.dialogue.trim() || null,
        },
      });
      setShot({ ...shot, description: '', dialogue: '' });
    });
  };

  const setShotStatus = (shotId: string, status: string) =>
    void run(async () => {
      await api(`/api/shots/${shotId}`, { method: 'PATCH', body: { status } });
    });

  const saveStoryboard = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api(`/api/projects/${id}/storyboards`, {
        method: 'POST',
        body: { title: storyboardTitle.trim() || t('storyboard.defaultTitle') },
      });
      setStoryboardTitle('');
    });
  };

  const project = data?.project;

  return (
    <>
      <TopBar
        title={project ? String(pick(project, 'title') ?? '') : t('projects.title')}
        actions={
          <Link className="btn btn-sm" to="/projects">
            {t('common.back')}
          </Link>
        }
      />
      <div className="content">
        <ErrorAlert error={loadError} />
        {error && <Alert kind="error">{error}</Alert>}

        {loading && !data ? (
          <Loading label={t('common.loading')} />
        ) : (
          data &&
          project && (
            <>
              <Card>
                <div className="spread">
                  <div>
                    <div className="row">
                      <Badge status={String(pick(project, 'status') ?? 'draft')} />
                      <span className="badge">{String(pick(project, 'kind') ?? '')}</span>
                      <span className="badge">{String(pick(project, 'aspectRatio') ?? '')}</span>
                      <span className="badge">
                        {String(pick(project, 'targetDurationSeconds') ?? '—')} {t('common.seconds')}
                      </span>
                    </div>
                    {pick<string>(project, 'description') && (
                      <p className="muted" style={{ marginTop: 10 }}>
                        {String(pick(project, 'description'))}
                      </p>
                    )}
                  </div>
                  <Link className="btn btn-primary btn-sm" to={`/studio?project=${id}`}>
                    {t('nav.studio')}
                  </Link>
                </div>
              </Card>

              <div className="tabs">
                <button type="button" className={`tab ${tab === 'structure' ? 'is-active' : ''}`} onClick={() => setTab('structure')}>
                  {t('projects.structure')}
                </button>
                <button type="button" className={`tab ${tab === 'shots' ? 'is-active' : ''}`} onClick={() => setTab('shots')}>
                  {t('projects.shots')} ({data.shots.length})
                </button>
                <button type="button" className={`tab ${tab === 'storyboard' ? 'is-active' : ''}`} onClick={() => setTab('storyboard')}>
                  {t('storyboard.title')}
                </button>
              </div>

              {tab === 'structure' && (
                <div className="grid grid-2">
                  <Card title={t('projects.episodes')} subtitle={`${data.episodes.length}`}>
                    <form className="stack" onSubmit={addEpisode}>
                      <Field label={t('common.name')}>
                        <input
                          required
                          value={episode.title}
                          onChange={(event) => setEpisode({ ...episode, title: event.target.value })}
                        />
                      </Field>
                      <Field label={t('projects.description')}>
                        <textarea
                          value={episode.synopsis}
                          onChange={(event) => setEpisode({ ...episode, synopsis: event.target.value })}
                        />
                      </Field>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                        {t('common.create')}
                      </button>
                    </form>
                    <ul className="list-reset" style={{ marginTop: 14 }}>
                      {data.episodes.map((row) => (
                        <li className="list-item" key={String(pick(row, 'id'))}>
                          <div>
                            <div>
                              #{String(pick(row, 'episodeNumber') ?? '')} {String(pick(row, 'title') ?? '')}
                            </div>
                            <div className="dim">{String(pick(row, 'synopsis') ?? '')}</div>
                          </div>
                          <Badge status={String(pick(row, 'status') ?? 'draft')} />
                        </li>
                      ))}
                    </ul>
                  </Card>

                  <Card title={t('projects.scenes')} subtitle={`${data.scenes.length}`}>
                    <form className="stack" onSubmit={addScene}>
                      <Field label={t('common.name')}>
                        <input
                          required
                          value={scene.title}
                          onChange={(event) => setScene({ ...scene, title: event.target.value })}
                        />
                      </Field>
                      <div className="form-row">
                        <Field label={t('projects.episodes')}>
                          <select
                            value={scene.episodeId}
                            onChange={(event) => setScene({ ...scene, episodeId: event.target.value })}
                          >
                            <option value="">—</option>
                            {data.episodes.map((row) => (
                              <option key={String(pick(row, 'id'))} value={String(pick(row, 'id'))}>
                                {String(pick(row, 'title') ?? '')}
                              </option>
                            ))}
                          </select>
                        </Field>
                        <Field label={t('scenes.location')}>
                          <input
                            value={scene.location}
                            onChange={(event) => setScene({ ...scene, location: event.target.value })}
                          />
                        </Field>
                        <Field label={t('scenes.timeOfDay')}>
                          <input
                            value={scene.timeOfDay}
                            onChange={(event) => setScene({ ...scene, timeOfDay: event.target.value })}
                          />
                        </Field>
                      </div>
                      <Field label={t('scenes.visualDirection')}>
                        <textarea
                          value={scene.visualDirection}
                          onChange={(event) => setScene({ ...scene, visualDirection: event.target.value })}
                        />
                      </Field>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                        {t('common.create')}
                      </button>
                    </form>
                    <ul className="list-reset" style={{ marginTop: 14 }}>
                      {data.scenes.map((row) => (
                        <li className="list-item" key={String(pick(row, 'id'))}>
                          <div>
                            <div>
                              #{String(pick(row, 'sceneNumber') ?? '')} {String(pick(row, 'title') ?? '')}
                            </div>
                            <div className="dim">
                              {[pick(row, 'location'), pick(row, 'timeOfDay'), pick(row, 'mood')]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>
                          <Badge status={String(pick(row, 'status') ?? 'draft')} />
                        </li>
                      ))}
                    </ul>
                  </Card>
                </div>
              )}

              {tab === 'shots' && (
                <div className="grid grid-2">
                  <Card title={t('projects.newShot')}>
                    <form className="stack" onSubmit={addShot}>
                      <Field label={t('projects.scenes')}>
                        <select value={shot.sceneId} onChange={(event) => setShot({ ...shot, sceneId: event.target.value })}>
                          <option value="">—</option>
                          {data.scenes.map((row) => (
                            <option key={String(pick(row, 'id'))} value={String(pick(row, 'id'))}>
                              {String(pick(row, 'title') ?? '')}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label={t('shots.description')}>
                        <textarea
                          value={shot.description}
                          onChange={(event) => setShot({ ...shot, description: event.target.value })}
                        />
                      </Field>
                      <div className="form-row">
                        <Field label={t('shots.angle')}>
                          <input
                            value={shot.cameraAngle}
                            onChange={(event) => setShot({ ...shot, cameraAngle: event.target.value })}
                          />
                        </Field>
                        <Field label={t('shots.movement')}>
                          <input
                            value={shot.cameraMovement}
                            onChange={(event) => setShot({ ...shot, cameraMovement: event.target.value })}
                          />
                        </Field>
                        <Field label={t('shots.lens')}>
                          <input value={shot.lens} onChange={(event) => setShot({ ...shot, lens: event.target.value })} />
                        </Field>
                        <Field label={t('studio.duration')}>
                          <input
                            type="number"
                            min={1}
                            max={600}
                            value={shot.durationSeconds}
                            onChange={(event) => setShot({ ...shot, durationSeconds: Number(event.target.value) })}
                          />
                        </Field>
                      </div>
                      <Field label={t('shots.dialogue')}>
                        <textarea
                          value={shot.dialogue}
                          onChange={(event) => setShot({ ...shot, dialogue: event.target.value })}
                        />
                      </Field>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                        {t('common.create')}
                      </button>
                    </form>
                  </Card>

                  <Card title={t('projects.shots')} subtitle={`${data.shots.length}`}>
                    {data.shots.length === 0 ? (
                      <p className="muted">{t('projects.noShots')}</p>
                    ) : (
                      <ul className="list-reset">
                        {data.shots.map((row) => (
                          <li className="list-item" key={String(pick(row, 'id'))}>
                            <div>
                              <div>
                                #{String(pick(row, 'shotNumber') ?? '')}{' '}
                                {String(pick(row, 'description') ?? '').slice(0, 60)}
                              </div>
                              <div className="dim">
                                {String(pick(row, 'cameraAngle') ?? '—')} ·{' '}
                                {String(pick(row, 'durationSeconds') ?? '')} {t('common.seconds')}
                              </div>
                            </div>
                            <select
                              value={String(pick(row, 'status') ?? 'draft')}
                              onChange={(event) => setShotStatus(String(pick(row, 'id')), event.target.value)}
                              disabled={busy}
                            >
                              {SHOT_STATUSES.map((status) => (
                                <option key={status} value={status}>
                                  {status}
                                </option>
                              ))}
                            </select>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                </div>
              )}

              {tab === 'storyboard' && (
                <div className="grid grid-2">
                  <Card title={t('storyboard.new')}>
                    <form className="stack" onSubmit={saveStoryboard}>
                      <Field label={t('common.name')}>
                        <input
                          value={storyboardTitle}
                          onChange={(event) => setStoryboardTitle(event.target.value)}
                          placeholder={t('storyboard.defaultTitle')}
                        />
                      </Field>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                        {t('storyboard.snapshot')}
                      </button>
                      <p className="dim">{t('storyboard.hint')}</p>
                    </form>
                  </Card>
                  <Card title={t('storyboard.title')} subtitle={`${data.storyboards.length}`}>
                    {data.storyboards.length === 0 ? (
                      <p className="muted">{t('storyboard.empty')}</p>
                    ) : (
                      <ul className="list-reset">
                        {data.storyboards.map((row) => (
                          <li className="list-item" key={String(pick(row, 'id'))}>
                            <div>
                              <div>{String(pick(row, 'title') ?? '')}</div>
                              <div className="dim">
                                v{String(pick(row, 'version') ?? 1)} ·{' '}
                                {String(pick(row, 'createdAt') ?? pick(row, 'created_at') ?? '')}
                              </div>
                            </div>
                            <Badge status={String(pick(row, 'status') ?? 'draft')} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                </div>
              )}
            </>
          )
        )}
      </div>
    </>
  );
}
