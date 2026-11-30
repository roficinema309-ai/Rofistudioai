import { useState } from 'react';
import { TopBar } from '../components/Shell.js';
import { Alert, Badge, Card, ErrorAlert, Field, Loading, useAsync } from '../components/ui.js';
import { api, errorMessage } from '../lib/api.js';
import { useI18n } from '../lib/i18n.js';
import { pick } from '../lib/shape.js';

interface CharacterRow {
  id: string;
  projectId?: string;
  project_id?: string;
  name: string;
  role: string;
  identity?: string;
  identity_?: string;
  appearance?: string;
  wardrobe?: string;
  personality?: string;
  voiceAssignment?: string;
  voice_assignment?: string;
  continuityNotes?: string;
  continuity_notes?: string;
  ageDescription?: string;
  age_description?: string;
  isLocked?: boolean;
  is_locked?: boolean;
}

const ROLES = ['lead', 'supporting', 'background', 'narrator', 'voice_only'];

const EMPTY = {
  name: '',
  role: 'lead',
  identity: '',
  ageDescription: '',
  appearance: '',
  wardrobe: '',
  personality: '',
  voiceAssignment: '',
  continuityNotes: '',
  referencePrompt: '',
};

export function CharactersPage() {
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY });

  const { data, error: loadError, loading, reload } = useAsync(async () => {
    const response = await api<{ characters: CharacterRow[] }>('/api/characters?limit=60');
    return response.characters;
  });

  const reset = () => {
    setForm({ ...EMPTY });
    setEditingId(null);
  };

  const startEdit = (character: CharacterRow) => {
    setEditingId(character.id);
    setForm({
      name: character.name,
      role: character.role,
      identity: pick<string>(character as never, 'identity') ?? '',
      ageDescription: pick<string>(character as never, 'ageDescription') ?? '',
      appearance: pick<string>(character as never, 'appearance') ?? '',
      wardrobe: pick<string>(character as never, 'wardrobe') ?? '',
      personality: pick<string>(character as never, 'personality') ?? '',
      voiceAssignment: pick<string>(character as never, 'voiceAssignment') ?? '',
      continuityNotes: pick<string>(character as never, 'continuityNotes') ?? '',
      referencePrompt: '',
    });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const payload = {
      name: form.name.trim(),
      role: form.role,
      identity: form.identity.trim() || null,
      ageDescription: form.ageDescription.trim() || null,
      appearance: form.appearance.trim() || null,
      wardrobe: form.wardrobe.trim() || null,
      personality: form.personality.trim() || null,
      voiceAssignment: form.voiceAssignment.trim() || null,
      continuityNotes: form.continuityNotes.trim() || null,
      referencePrompt: form.referencePrompt.trim() || null,
    };
    try {
      if (editingId) {
        await api(`/api/characters/${editingId}`, { method: 'PATCH', body: payload });
      } else {
        await api('/api/characters', { method: 'POST', body: payload });
      }
      reset();
      await reload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/characters/${id}`, { method: 'DELETE' });
      if (editingId === id) reset();
      await reload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar title={t('characters.title')} actions={<Badge status="info" label={t('characters.bible')} />} />
      <div className="content">
        <ErrorAlert error={loadError} />
        {error && <Alert kind="error">{error}</Alert>}
        <p className="muted">{t('characters.hint')}</p>

        <div className="grid grid-2">
          <Card title={editingId ? t('common.edit') : t('characters.new')}>
            <form className="stack" onSubmit={submit}>
              <Field label={t('common.name')}>
                <input
                  required
                  minLength={1}
                  maxLength={120}
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                />
              </Field>
              <div className="form-row">
                <Field label={t('characters.role')}>
                  <select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>
                    {ROLES.map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('characters.age')}>
                  <input
                    value={form.ageDescription}
                    maxLength={120}
                    onChange={(event) => setForm({ ...form, ageDescription: event.target.value })}
                  />
                </Field>
              </div>
              <Field label={t('characters.identity')}>
                <textarea
                  value={form.identity}
                  onChange={(event) => setForm({ ...form, identity: event.target.value })}
                />
              </Field>
              <Field label={t('characters.appearance')}>
                <textarea
                  value={form.appearance}
                  onChange={(event) => setForm({ ...form, appearance: event.target.value })}
                />
              </Field>
              <Field label={t('characters.wardrobe')}>
                <textarea
                  value={form.wardrobe}
                  onChange={(event) => setForm({ ...form, wardrobe: event.target.value })}
                />
              </Field>
              <Field label={t('characters.personality')}>
                <textarea
                  value={form.personality}
                  onChange={(event) => setForm({ ...form, personality: event.target.value })}
                />
              </Field>
              <div className="form-row">
                <Field label={t('characters.voice')}>
                  <input
                    value={form.voiceAssignment}
                    maxLength={120}
                    onChange={(event) => setForm({ ...form, voiceAssignment: event.target.value })}
                  />
                </Field>
              </div>
              <Field label={t('characters.continuity')}>
                <textarea
                  value={form.continuityNotes}
                  onChange={(event) => setForm({ ...form, continuityNotes: event.target.value })}
                />
              </Field>
              <Field label={t('characters.referencePrompt')}>
                <textarea
                  value={form.referencePrompt}
                  onChange={(event) => setForm({ ...form, referencePrompt: event.target.value })}
                />
              </Field>
              <div className="row">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {editingId ? t('common.save') : t('common.create')}
                </button>
                {editingId && (
                  <button type="button" className="btn btn-ghost" onClick={reset}>
                    {t('common.cancel')}
                  </button>
                )}
              </div>
            </form>
          </Card>

          <Card title={t('characters.title')} subtitle={`${data?.length ?? 0}`}>
            {loading && !data ? (
              <Loading label={t('common.loading')} />
            ) : !data || data.length === 0 ? (
              <p className="muted">{t('characters.empty')}</p>
            ) : (
              <ul className="list-reset">
                {data.map((character) => (
                  <li className="list-item" key={character.id}>
                    <div>
                      <div>
                        {character.name} <span className="dim">· {character.role}</span>
                      </div>
                      <div className="dim">
                        {pick<string>(character as never, 'voiceAssignment') ?? t('characters.noVoice')}
                      </div>
                    </div>
                    <div className="row">
                      <button type="button" className="btn btn-sm" onClick={() => startEdit(character)}>
                        {t('common.edit')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => void remove(character.id)}
                        disabled={busy}
                      >
                        {t('common.delete')}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
