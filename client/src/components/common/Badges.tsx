import type { IncidentStatus, ModelTier, ServiceHealth, Severity } from '../../types';

export function SeverityBadge({ severity, pulse }: { severity: Severity; pulse?: boolean }) {
  const styles: Record<Severity, string> = {
    P0: 'bg-[#F06449]/15 text-[#9E2A17] dark:text-[#FF9E8A] border-[#F06449]/40',
    P1: 'bg-burnt-500/15 text-burnt-700 dark:text-burnt-300 border-burnt-500/40',
    P2: 'bg-gold-500/15 text-gold-700 dark:text-gold-300 border-gold-400/40',
    P3: 'bg-mocha-500/15 text-mocha-700 dark:text-inkMuted border-mocha-500/35',
  };
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold border ${styles[severity]}`}>
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          severity === 'P0'
            ? `bg-[#F06449] ${pulse !== false ? 'animate-pulseDot' : ''}`
            : severity === 'P1'
              ? 'bg-burnt-400'
              : severity === 'P2'
                ? 'bg-gold-400'
                : 'bg-mocha-400'
        }`}
      />
      {severity}
    </span>
  );
}

export function StatusBadge({ status }: { status: IncidentStatus }) {
  const styles: Record<IncidentStatus, string> = {
    triggered: 'bg-[#F06449]/15 text-[#9E2A17] dark:text-[#FF9E8A] border-[#F06449]/35',
    acknowledged: 'bg-burnt-500/15 text-burnt-700 dark:text-burnt-300 border-burnt-500/35',
    investigating: 'bg-gold-400/15 text-gold-700 dark:text-gold-200 border-gold-400/40',
    mitigated: 'bg-gold-300/15 text-gold-800 dark:text-gold-300 border-gold-300/35',
    resolved: 'bg-sage-500/15 text-sage-600 dark:text-sage-300 border-sage-400/35',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium capitalize border ${styles[status]}`}>
      {status}
    </span>
  );
}

export function TierBadge({ tier, showEffort }: { tier: ModelTier; showEffort?: string }) {
  const map: Record<ModelTier, { label: string; cls: string; dot: string }> = {
    luna: {
      label: 'GPT-5.6 Luna',
      cls: 'bg-[#E8DFD1]/15 text-mocha-700 dark:text-[#F0E6D8] border-[#C8B5A2]/40',
      dot: 'bg-[#E8DFD1]',
    },
    terra: {
      label: 'GPT-5.6 Terra',
      cls: 'bg-gold-400/15 text-gold-700 dark:text-gold-200 border-gold-400/40',
      dot: 'bg-gold-300',
    },
    sol: {
      label: 'GPT-5.6 Sol',
      cls: 'bg-burnt-500/15 text-burnt-700 dark:text-burnt-300 border-burnt-500/40',
      dot: 'bg-burnt-400',
    },
  };
  const cfg = map[tier];
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold border ${cfg.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
      {showEffort ? <span className="opacity-70 font-normal">· {showEffort}</span> : null}
    </span>
  );
}

export function ModelBadge({ tier, effort }: { tier: ModelTier; effort?: string }) {
  return <TierBadge tier={tier} showEffort={effort} />;
}

export function HealthBadge({ health }: { health: ServiceHealth }) {
  const map: Record<ServiceHealth, { label: string; dot: string; cls: string }> = {
    healthy: { label: 'Operational', dot: 'bg-sage-400', cls: 'text-sage-600 dark:text-sage-300' },
    degraded: { label: 'Degraded', dot: 'bg-burnt-400 animate-pulseDot', cls: 'text-burnt-700 dark:text-burnt-300' },
    outage: { label: 'Major Outage', dot: 'bg-[#F06449] animate-pulseDot', cls: 'text-[#9E2A17] dark:text-[#FF9E8A]' },
    maintenance: { label: 'Maintenance', dot: 'bg-mocha-400', cls: 'text-inkMuted' },
  };
  const cfg = map[health];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${cfg.cls}`}>
      <span className={`w-2 h-2 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
}
