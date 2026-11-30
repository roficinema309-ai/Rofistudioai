import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Shell } from './components/Shell.js';
import { useAuth } from './lib/auth.js';
import { useI18n } from './lib/i18n.js';
import { AuthPage } from './pages/Auth.js';
import { DashboardPage } from './pages/Dashboard.js';
import { ProjectsPage } from './pages/Projects.js';
import { ProjectDetailPage } from './pages/ProjectDetail.js';
import { CharactersPage } from './pages/Characters.js';
import { StudioPage } from './pages/Studio.js';
import { MediaPage } from './pages/Media.js';
import { CreditsPage } from './pages/Credits.js';
import { SettingsPage } from './pages/Settings.js';
import { OwnerPage } from './pages/Owner.js';

export function App() {
  const { user, loading } = useAuth();
  const { t } = useI18n();

  if (loading) {
    return (
      <div className="center">
        <div className="stack" style={{ alignItems: 'center' }}>
          <div className="brand-mark">RC</div>
          <p className="muted">{t('common.loading')}</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<DashboardPage />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/:id" element={<ProjectDetailPage />} />
          <Route path="/characters" element={<CharactersPage />} />
          <Route path="/studio" element={<StudioPage />} />
          <Route path="/media" element={<MediaPage />} />
          <Route path="/credits" element={<CreditsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/owner" element={user.isOwner ? <OwnerPage /> : <Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
