import { useState } from 'react';
import { TopBar } from '../components/Shell.js';
import { Alert, Card, ErrorAlert, Field, Loading, useAsync } from '../components/ui.js';
import { api, errorMessage } from '../lib/api.js';
import { useAuth } from '../lib/auth.js';
import { useDateFormatter, useI18n, type Locale } from '../lib/i18n.js';

interface SessionRow {
  id: string;
  current: boolean;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  lastSeenAt: string | null;
}

export function SettingsPage() {
  const { user, refresh } = useAuth();
  const { t, locale, setLocale } = useI18n();
  const formatDate = useDateFormatter();
  const [profile, setProfile] = useState({
    displayName: user?.displayName ?? '',
    timezone: user?.timezone ?? 'UTC',
    bio: user?.bio ?? '',
    country: user?.country ?? '',
  });
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '' });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sessions = useAsync(async () => {
    const response = await api<{ sessions: SessionRow[] }>('/api/auth/sessions');
    return response.sessions;
  });

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api('/api/auth/profile', {
        method: 'PATCH',
        body: {
          displayName: profile.displayName.trim(),
          timezone: profile.timezone.trim() || 'UTC',
          bio: profile.bio.trim() || null,
          country: profile.country.trim() || null,
          locale,
        },
      });
      await refresh();
      setNotice(t('settings.saved'));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api('/api/auth/password', { method: 'POST', body: passwords });
      setPasswords({ currentPassword: '', newPassword: '' });
      setNotice(t('settings.passwordChanged'));
      await sessions.reload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/auth/sessions/${id}`, { method: 'DELETE' });
      await sessions.reload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar title={t('nav.settings')} />
      <div className="content">
        {error && <Alert kind="error">{error}</Alert>}
        {notice && <Alert kind="success">{notice}</Alert>}

        <div className="grid grid-2">
          <Card title={t('settings.profile')} subtitle={user?.email}>
            <form className="stack" onSubmit={saveProfile}>
              <Field label={t('common.name')}>
                <input
                  required
                  maxLength={120}
                  value={profile.displayName}
                  onChange={(event) => setProfile({ ...profile, displayName: event.target.value })}
                />
              </Field>
              <div className="form-row">
                <Field label={t('settings.timezone')}>
                  <input
                    value={profile.timezone}
                    onChange={(event) => setProfile({ ...profile, timezone: event.target.value })}
                  />
                </Field>
                <Field label={t('settings.country')}>
                  <input
                    value={profile.country}
                    onChange={(event) => setProfile({ ...profile, country: event.target.value })}
                  />
                </Field>
              </div>
              <Field label={t('settings.bio')}>
                <textarea value={profile.bio} onChange={(event) => setProfile({ ...profile, bio: event.target.value })} />
              </Field>
              <Field label={t('settings.language')}>
                <select value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
                  <option value="ar">العربية</option>
                  <option value="en">English</option>
                </select>
              </Field>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {t('common.save')}
              </button>
            </form>
          </Card>

          <div className="stack">
            <Card title={t('settings.password')}>
              <form className="stack" onSubmit={changePassword}>
                <Field label={t('settings.currentPassword')}>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={passwords.currentPassword}
                    onChange={(event) => setPasswords({ ...passwords, currentPassword: event.target.value })}
                  />
                </Field>
                <Field label={t('settings.newPassword')} hint={t('settings.passwordHint')}>
                  <input
                    type="password"
                    required
                    minLength={10}
                    autoComplete="new-password"
                    value={passwords.newPassword}
                    onChange={(event) => setPasswords({ ...passwords, newPassword: event.target.value })}
                  />
                </Field>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {t('settings.changePassword')}
                </button>
              </form>
            </Card>

            <Card title={t('settings.sessions')} subtitle={t('settings.sessionsHint')}>
              {sessions.loading && !sessions.data ? (
                <Loading label={t('common.loading')} />
              ) : (
                <ul className="list-reset">
                  {(sessions.data ?? []).map((session) => (
                    <li className="list-item" key={session.id}>
                      <div>
                        <div className="mono dim">{session.userAgent?.slice(0, 42) ?? '—'}</div>
                        <div className="dim">
                          {formatDate(session.createdAt)}
                          {session.current ? ` · ${t('settings.currentSession')}` : ''}
                        </div>
                      </div>
                      {!session.current && (
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => void revoke(session.id)}>
                          {t('settings.revoke')}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}
