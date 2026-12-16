import { Navigate, Route, Routes } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from './context/AuthContext';
import { AppShell } from './components/layout/AppShell';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { IncidentsPage } from './pages/IncidentsPage';
import { IncidentDetailPage } from './pages/IncidentDetailPage';
import { ServicesPage } from './pages/ServicesPage';
import { RunbooksPage } from './pages/RunbooksPage';
import { PostmortemsPage } from './pages/PostmortemsPage';
import { TelemetryPage } from './pages/TelemetryPage';
import { BenchmarksPage } from './pages/BenchmarksPage';
import { StatusPage } from './pages/StatusPage';
import { SettingsPage } from './pages/SettingsPage';

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="h-full flex flex-col items-center justify-center bg-canvas gap-3">
        <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-gold-200 via-gold-400 to-burnt-600 flex items-center justify-center shadow-gold animate-pulse">
          <ShieldCheck className="w-5 h-5 text-mocha-950" />
        </div>
        <span className="text-xs font-mono text-inkFaint">Initializing SentinelOps…</span>
      </div>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/status" element={<div className="p-6"><StatusPage /></div>} />
        <Route path="/status/:slug" element={<div className="p-6"><StatusPage /></div>} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }

  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/incidents" element={<IncidentsPage />} />
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
        <Route path="/archive" element={<BenchmarksPage />} />
        <Route path="/services" element={<ServicesPage />} />
        <Route path="/runbooks" element={<RunbooksPage />} />
        <Route path="/postmortems" element={<PostmortemsPage />} />
        <Route path="/telemetry" element={<TelemetryPage />} />
        <Route path="/status" element={<StatusPage />} />
        <Route path="/status/:slug" element={<StatusPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}
