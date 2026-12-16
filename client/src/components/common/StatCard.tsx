import React from 'react';
import { TiltCard } from '../three/TiltCard';

export function StatCard({
  label,
  value,
  sub,
  icon,
  tone = 'default',
  onClick,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon?: React.ReactNode;
  tone?: 'default' | 'danger' | 'accent' | 'emerald' | 'amber';
  onClick?: () => void;
}) {
  const valueTone =
    tone === 'danger'
      ? 'text-[#B5341E] dark:text-[#FF9E8A]'
      : tone === 'accent'
        ? 'text-gold-700 dark:text-gold-200'
        : tone === 'emerald'
          ? 'text-sage-600 dark:text-sage-300'
          : tone === 'amber'
            ? 'text-burnt-700 dark:text-burnt-300'
            : 'text-ink';

  const iconTone =
    tone === 'danger'
      ? 'bg-[#F06449]/12 border-[#F06449]/30 text-[#F06449]'
      : tone === 'accent'
        ? 'bg-gold-300/12 border-gold-300/30 text-gold-600 dark:text-gold-300'
        : tone === 'emerald'
          ? 'bg-sage-400/12 border-sage-400/30 text-sage-600 dark:text-sage-300'
          : tone === 'amber'
            ? 'bg-burnt-500/12 border-burnt-500/30 text-burnt-600 dark:text-burnt-300'
            : 'bg-subtle border-line text-inkMuted';

  return (
    <TiltCard maxTilt={5}>
      <div
        onClick={onClick}
        className={`card p-4 h-full flex flex-col justify-between gap-2.5 transition-colors ${
          onClick ? 'cursor-pointer hover:border-gold-300/45' : ''
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="label-xs">{label}</span>
          {icon ? <span className={`w-7 h-7 rounded-lg border flex items-center justify-center ${iconTone}`}>{icon}</span> : null}
        </div>
        <div>
          <div className={`text-2xl font-bold tracking-tight tabular-nums ${valueTone}`}>{value}</div>
          {sub ? <p className="text-[11.5px] text-inkMuted mt-1 leading-snug">{sub}</p> : null}
        </div>
      </div>
    </TiltCard>
  );
}
