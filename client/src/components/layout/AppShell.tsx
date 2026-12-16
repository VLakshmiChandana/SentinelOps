import React, { useEffect, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Archive,
  BookOpen,
  Cpu,
  FileText,
  Flame,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Network,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { initials } from '../../lib/format';
import { CommandPalette } from './CommandPalette';
import { SimulateOutageModal } from '../incidents/SimulateOutageModal';

const NAV = [
  { to: '/', label: 'Command Center', icon: LayoutDashboard, end: true },
  { to: '/incidents', label: 'Incidents', icon: AlertTriangle },
  { to: '/archive', label: 'Outage Archive', icon: Archive },
  { to: '/services', label: '3D Topology', icon: Network },
  { to: '/runbooks', label: 'Runbooks', icon: BookOpen },
  { to: '/postmortems', label: 'Postmortems', icon: FileText },
  { to: '/telemetry', label: 'GPT-5.6 FinOps', icon: Cpu },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, aiMode, logout, canWrite, sseConnected, theme, toggleTheme } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [simOpen, setSimOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const dark = theme === 'dark';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleLogout = async () => {
    await logout();
    toast({ kind: 'info', title: 'Signed out safely' });
    navigate('/login');
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-surface">
      {/* Brand mark */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-line">
        <button onClick={() => navigate('/')} className="flex items-center gap-3 text-left group">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-gold-200 via-gold-400 to-burnt-600 flex items-center justify-center shadow-gold shrink-0">
            <ShieldCheck className="w-4.5 h-4.5 text-mocha-950" strokeWidth={2.4} />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-bold tracking-tight text-ink flex items-center gap-1.5">
              SentinelOps
            </div>
            <div className="text-[10.5px] text-inkFaint truncate font-medium">{user?.workspaceName ?? 'Aurelia Cloud Ops'}</div>
          </div>
        </button>
        <button onClick={() => setMobileOpen(false)} className="lg:hidden p-1 text-inkMuted hover:text-ink">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        <div className="px-2.5 pb-1.5 label-xs">Operations</div>
        {NAV.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `relative flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all ${
                  isActive
                    ? 'bg-gradient-to-r from-gold-300/16 via-burnt-500/10 to-transparent text-gold-700 dark:text-gold-200 border border-gold-300/30 shadow-sm'
                    : 'text-inkMuted hover:text-ink hover:bg-subtle border border-transparent'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive ? <span className="absolute left-0 top-2.5 bottom-2.5 w-0.5 rounded-full bg-gold-300" /> : null}
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-gold-600 dark:text-gold-300' : ''}`} />
                  <span>{item.label}</span>
                  {item.to === '/archive' ? (
                    <span className="ml-auto text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-burnt-500/15 text-burnt-700 dark:text-burnt-300 border border-burnt-500/30">
                      10
                    </span>
                  ) : null}
                </>
              )}
            </NavLink>
          );
        })}

        <div className="pt-5 px-2.5 pb-1.5 label-xs">External</div>
        <NavLink
          to="/status"
          onClick={() => setMobileOpen(false)}
          className={({ isActive }) =>
            `flex items-center gap-3 px-3 py-2 rounded-xl text-[13px] font-medium border transition-colors ${
              isActive
                ? 'bg-gradient-to-r from-gold-300/16 via-burnt-500/10 to-transparent text-gold-700 dark:text-gold-200 border-gold-300/30'
                : 'text-inkMuted hover:text-ink hover:bg-subtle border-transparent'
            }`
          }
        >
          <Globe className="w-4 h-4 shrink-0" />
          <span>Public Status Page</span>
        </NavLink>
      </nav>

      {/* AI Engine Status Card */}
      <div className="px-3.5 pb-3">
        <button
          onClick={() => {
            setMobileOpen(false);
            navigate('/settings');
          }}
          className="w-full p-3 rounded-xl bg-panel border border-line hover:border-gold-300/40 text-left transition-colors"
        >
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-mono font-semibold text-ink flex items-center gap-1.5">
              <span className={`w-1.5 h-1.5 rounded-full ${aiMode === 'live' ? 'bg-sage-400 animate-pulseDot' : 'bg-gold-300'}`} />
              {aiMode === 'live' ? 'GPT-5.6 Live API' : 'GPT-5.6 Sandbox'}
            </span>
            <span className="text-[10px] text-inkFaint font-mono">3 tiers</span>
          </div>
          <p className="text-[10.5px] text-inkMuted mt-1 leading-tight">
            {aiMode === 'live' ? 'Luna · Terra · Sol routed live' : 'Demo mode · Add key in Settings'}
          </p>
        </button>
      </div>

      {/* User profile footer */}
      <div className="p-3.5 border-t border-line">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full bg-gradient-to-br from-gold-300/25 to-burnt-500/25 border border-gold-300/40 flex items-center justify-center text-xs font-bold text-gold-700 dark:text-gold-200 shrink-0">
            {initials(user?.name ?? 'U')}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-ink truncate">{user?.name}</div>
            <div className="text-[10.5px] text-inkFaint font-mono uppercase tracking-wider">{user?.role}</div>
          </div>
          <button
            onClick={handleLogout}
            title="Sign out"
            className="p-1.5 rounded-lg text-inkFaint hover:text-burnt-400 hover:bg-burnt-500/10 transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-canvas text-ink">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 border-r border-line flex-col">{sidebarContent}</aside>

      {/* Mobile drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 border-r border-line shadow-2xl">{sidebarContent}</div>
          <div className="flex-1 bg-black/70 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
        </div>
      ) : null}

      {/* Main viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 shrink-0 bg-surface/90 backdrop-blur-md border-b border-line px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-1 max-w-md">
            <button onClick={() => setMobileOpen(true)} className="lg:hidden p-1.5 rounded-lg text-inkMuted hover:bg-subtle">
              <Menu className="w-4.5 h-4.5" />
            </button>
            <button
              onClick={() => setCmdOpen(true)}
              className="w-full flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-panel border border-line hover:border-gold-300/45 text-xs text-inkFaint transition-colors"
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="w-3.5 h-3.5 text-gold-600 dark:text-gold-300/80" />
                <span>Search incidents, benchmarks, runbooks…</span>
              </span>
              <kbd className="hidden sm:inline px-1.5 py-0.5 rounded bg-subtle border border-line text-[10px] font-mono text-inkMuted">
                ⌘K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-mono border ${
                sseConnected
                  ? 'bg-sage-400/10 text-sage-600 dark:text-sage-300 border-sage-400/30'
                  : 'bg-gold-400/10 text-gold-700 dark:text-gold-300 border-gold-400/30'
              }`}
            >
              <Activity className={`w-3 h-3 ${sseConnected ? 'animate-pulseDot' : ''}`} />
              {sseConnected ? 'Telemetry Live' : 'Syncing'}
            </span>

            {canWrite ? (
              <button onClick={() => setSimOpen(true)} className="btn-amber-solid text-xs py-2 px-3.5">
                <Flame className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Simulate Outage</span>
              </button>
            ) : (
              <span className="hidden sm:inline text-[11px] px-2.5 py-1 rounded-lg bg-subtle border border-line text-inkFaint font-mono">
                Read-only
              </span>
            )}

            <button
              onClick={toggleTheme}
              title={dark ? 'Switch to warm parchment light mode' : 'Switch to espresso dark mode'}
              className="p-2 rounded-xl bg-panel border border-line text-inkMuted hover:text-gold-600 dark:hover:text-gold-300 hover:border-gold-300/40 transition-colors"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto mocha-ambient">
          <div className="max-w-[1440px] mx-auto px-4 lg:px-7 py-6">
            {children}
          </div>
        </main>
      </div>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} onOpenSimulator={() => canWrite && setSimOpen(true)} />
      {canWrite ? <SimulateOutageModal open={simOpen} onClose={() => setSimOpen(false)} /> : null}
    </div>
  );
}
