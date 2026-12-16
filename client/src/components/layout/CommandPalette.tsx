import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Flame, Server, BookOpen, Zap, ArrowRight, Activity, BarChart3, Settings } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import type { IncidentItem, RunbookItem, ServiceItem } from '../../types';
import { SeverityBadge } from '../common/Badges';

export function CommandPalette({
  open,
  onClose,
  onOpenSimulator,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSimulator: () => void;
}) {
  const { canWrite } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{
    incidents: IncidentItem[];
    services: ServiceItem[];
    runbooks: RunbookItem[];
  }>({ incidents: [], services: [], runbooks: [] });

  useEffect(() => {
    if (!open) {
      setQ('');
      return;
    }
    const handle = setTimeout(async () => {
      try {
        const data = await api.get<typeof results>(`/api/v1/search?q=${encodeURIComponent(q)}`);
        setResults(data);
      } catch {
        // ignore
      }
    }, 140);
    return () => clearTimeout(handle);
  }, [open, q]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const go = (path: string) => {
    navigate(path);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-xl bg-panel border border-lineStrong rounded-2xl shadow-2xl overflow-hidden animate-slideUp">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-line">
          <Search className="w-4 h-4 text-inkFaint" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search incidents (FTS5), services, runbooks, or actions..."
            className="flex-1 bg-transparent text-sm text-ink placeholder:text-inkFaint focus:outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-subtle border border-line text-inkFaint">ESC</kbd>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2 space-y-3">
          {/* Quick Actions */}
          <div>
            <div className="px-2.5 py-1 label-xs">Quick Actions</div>
            {canWrite && (
              <button
                onClick={() => {
                  onClose();
                  onOpenSimulator();
                }}
                className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-sm text-ink hover:bg-panelHover transition-colors"
              >
                <span className="flex items-center gap-2.5">
                  <Zap className="w-4 h-4 text-rose-400" />
                  Simulate Production Outage
                </span>
                <span className="text-[11px] text-inkFaint">Trigger burst</span>
              </button>
            )}
            <div className="grid grid-cols-3 gap-1 mt-1">
              {[
                { label: 'Dashboard', to: '/', Icon: Activity },
                { label: 'AI Telemetry', to: '/telemetry', Icon: BarChart3 },
                { label: 'Settings', to: '/settings', Icon: Settings },
              ].map((item) => (
                <button
                  key={item.to}
                  onClick={() => go(item.to)}
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-inkMuted hover:text-ink hover:bg-panelHover"
                >
                  <item.Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {results.incidents.length > 0 && (
            <div>
              <div className="px-2.5 py-1 label-xs">Incidents</div>
              {results.incidents.map((inc) => (
                <button
                  key={inc.id}
                  onClick={() => go(`/incidents/${inc.incident_key}`)}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-panelHover transition-colors"
                >
                  <Flame className="w-3.5 h-3.5 text-inkFaint shrink-0" />
                  <SeverityBadge severity={inc.severity} />
                  <span className="font-mono text-xs text-inkMuted shrink-0">{inc.incident_key}</span>
                  <span className="text-sm text-ink truncate flex-1">{inc.title}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-inkFaint shrink-0" />
                </button>
              ))}
            </div>
          )}

          {results.services.length > 0 && (
            <div>
              <div className="px-2.5 py-1 label-xs">Services</div>
              {results.services.map((svc) => (
                <button
                  key={svc.id}
                  onClick={() => go('/services')}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left hover:bg-panelHover"
                >
                  <Server className="w-3.5 h-3.5 text-accent shrink-0" />
                  <span className="text-sm text-ink flex-1">{svc.name}</span>
                  <span className="font-mono text-[11px] text-inkFaint">{svc.owner_team}</span>
                </button>
              ))}
            </div>
          )}

          {results.runbooks.length > 0 && (
            <div>
              <div className="px-2.5 py-1 label-xs">Runbooks</div>
              {results.runbooks.map((rb) => (
                <button
                  key={rb.id}
                  onClick={() => go('/runbooks')}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left hover:bg-panelHover"
                >
                  <BookOpen className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="text-sm text-ink truncate flex-1">{rb.title}</span>
                  <span className="text-[11px] text-inkFaint capitalize">{rb.category}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
