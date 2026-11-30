import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessage } from '../lib/api.js';
import { useAuth } from '../lib/auth.js';
import { useI18n } from '../lib/i18n.js';
import { Alert, Field } from '../components/ui.js';

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { login, register } = useAuth();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        await login(email.trim().toLowerCase(), password);
      } else {
        await register({ email: email.trim().toLowerCase(), password, displayName: displayName.trim() || undefined, locale });
      }
      navigate('/', { replace: true });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="auth-hero">
          <div className="brand-mark" style={{ width: 52, height: 52, borderRadius: 15, fontSize: '1.1rem' }}>
            RC
          </div>
          <h1 style={{ marginBottom: 0 }}>ROFI CINEMA AI</h1>
          <div className="dim">{t('app.tagline')}</div>
        </div>

        <form className="card stack" onSubmit={submit}>
          <h2 className="card-title">{mode === 'login' ? t('auth.loginTitle') : t('auth.registerTitle')}</h2>

          {error && <Alert kind="error">{error}</Alert>}

          {mode === 'register' && (
            <Field label={t('auth.displayName')}>
              <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={80} />
            </Field>
          )}

          <Field label={t('auth.email')}>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>

          <Field label={t('auth.password')} hint={mode === 'register' ? '10+' : undefined}>
            <input
              type="password"
              required
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>

          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t('common.loading') : mode === 'login' ? t('auth.submitLogin') : t('auth.submitRegister')}
          </button>

          <div className="dim" style={{ textAlign: 'center' }}>
            {mode === 'login' ? (
              <>
                {t('auth.noAccount')} <Link to="/register">{t('nav.register')}</Link>
              </>
            ) : (
              <>
                {t('auth.haveAccount')} <Link to="/login">{t('nav.login')}</Link>
              </>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
