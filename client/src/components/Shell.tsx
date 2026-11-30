import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.js';
import { useI18n, type Locale } from '../lib/i18n.js';

const NAV = [
  { to: '/', key: 'nav.dashboard', end: true },
  { to: '/projects', key: 'nav.projects' },
  { to: '/studio', key: 'nav.studio' },
  { to: '/characters', key: 'nav.characters' },
  { to: '/media', key: 'nav.media' },
  { to: '/credits', key: 'nav.credits' },
  { to: '/settings', key: 'nav.settings' },
];

export function Shell() {
  const { user, logout } = useAuth();
  const { t, locale, setLocale } = useI18n();
  const navigate = useNavigate();

  const signOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">RC</div>
          <div>
            <div className="brand-name">ROFI CINEMA AI</div>
            <div className="brand-sub">{t('app.tagline')}</div>
          </div>
        </div>

        <nav className="nav">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
            >
              {t(item.key)}
            </NavLink>
          ))}
          {user?.isOwner && (
            <NavLink to="/owner" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {t('nav.owner')}
            </NavLink>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="dim" style={{ overflowWrap: 'anywhere' }}>
            {user?.displayName}
            <br />
            <span className="mono">{user?.email}</span>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <select
              aria-label={t('common.language')}
              value={locale}
              onChange={(event) => setLocale(event.target.value as Locale)}
              style={{ width: 'auto' }}
            >
              <option value="ar">العربية</option>
              <option value="en">English</option>
            </select>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => void signOut()}>
              {t('nav.logout')}
            </button>
          </div>
        </div>
      </aside>

      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}

export function TopBar({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <header className="topbar">
      <div className="topbar-title">
        {title}
        {subtitle && <span className="topbar-subtitle">{subtitle}</span>}
      </div>
      <div className="topbar-actions">{actions}</div>
    </header>
  );
}
