import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Zap, Loader2, GitCommitHorizontal, BellRing } from 'lucide-react';
import { Modal } from '../common/Modal';
import { SeverityBadge } from '../common/Badges';
import { api } from '../../lib/api';
import type { IncidentItem, OutageScenario } from '../../types';
import { useToast } from '../../context/ToastContext';

export function SimulateOutageModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [scenarios, setScenarios] = useState<OutageScenario[]>([]);
  const [runningId, setRunningId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    api
      .get<{ scenarios: OutageScenario[] }>('/api/v1/simulator/scenarios')
      .then((d) => setScenarios(d.scenarios))
      .catch(() => {});
  }, [open]);

  const launch = async (scenarioId: string) => {
    setRunningId(scenarioId);
    try {
      const res = await api.post<{ incident: IncidentItem; deploymentSha: string; alertsInjected: number }>(
        '/api/v1/simulator/trigger',
        { scenarioId }
      );
      toast({
        kind: 'success',
        title: `${res.incident.incident_key} triggered (${res.alertsInjected} alerts deduplicated)`,
        description: `Injected suspect commit ${res.deploymentSha} & queued Luna → Terra → Sol pipeline.`,
      });
      onClose();
      navigate(`/incidents/${res.incident.incident_key}`);
    } catch (err) {
      toast({ kind: 'error', title: 'Simulation failed', description: (err as Error).message });
    } finally {
      setRunningId(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Production Outage Simulator"
      subtitle="Injects a realistic suspect deployment diff + correlated alert burst through the real deduplication engine and queues an automated GPT-5.6 Luna → Terra → Sol investigation."
    >
      <div className="space-y-2.5">
        {scenarios.map((s) => {
          const busy = runningId === s.id;
          return (
            <div
              key={s.id}
              className="p-4 rounded-xl bg-surface border border-line hover:border-lineStrong transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <SeverityBadge severity={s.severity} pulse={s.severity === 'P0'} />
                  <h3 className="text-sm font-semibold text-ink">{s.name}</h3>
                  {s.referenceLabel && (
                    <span className="font-mono text-[10px] text-gold-700 dark:text-gold-300 bg-gold-300/12 border border-gold-300/30 px-1.5 py-0.5 rounded">
                      {s.referenceLabel}
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-burnt-700 dark:text-burnt-300 bg-burnt-500/12 px-1.5 py-0.5 rounded">
                    {s.serviceSlug}
                  </span>
                </div>
                <p className="text-xs text-inkMuted leading-relaxed">{s.summary}</p>
                <div className="flex items-center gap-4 text-[11px] text-inkFaint font-mono">
                  <span className="inline-flex items-center gap-1">
                    <BellRing className="w-3 h-3" /> {s.burstCount} alerts → 1 incident
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <GitCommitHorizontal className="w-3 h-3" /> Injects faulty git diff
                  </span>
                </div>
              </div>
              <button
                onClick={() => void launch(s.id)}
                disabled={runningId !== null}
                className="btn-danger text-xs shrink-0 px-3.5 py-2"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                {busy ? 'Injecting...' : 'Trigger'}
              </button>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
