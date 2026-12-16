export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '—';
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  return `${day}d ago`;
}

export function formatDurationMin(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0m';
  if (minutes < 1) return `${Math.round(minutes * 60)}s`;
  if (minutes < 60) return `${minutes.toFixed(1).replace(/\.0$/, '')}m`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function formatSlaCountdown(dueIso: string, completedIso?: string | null): { label: string; breached: boolean; urgent: boolean } {
  const ref = completedIso ? new Date(completedIso).getTime() : Date.now();
  const diffMin = Math.round((new Date(dueIso).getTime() - ref) / 60_000);
  if (completedIso) {
    return diffMin >= 0
      ? { label: `Met (${formatDurationMin(diffMin)} spare)`, breached: false, urgent: false }
      : { label: `Breached (+${formatDurationMin(Math.abs(diffMin))})`, breached: true, urgent: false };
  }
  if (diffMin < 0) {
    return { label: `Overdue ${formatDurationMin(Math.abs(diffMin))}`, breached: true, urgent: true };
  }
  return {
    label: `${formatDurationMin(diffMin)} left`,
    breached: false,
    urgent: diffMin <= 15,
  };
}

export function formatUsd(amount: number, digits = 4): string {
  if (!Number.isFinite(amount)) return '$0.00';
  if (amount >= 1) return `$${amount.toFixed(2)}`;
  if (amount >= 0.01) return `$${amount.toFixed(3)}`;
  return `$${amount.toFixed(digits)}`;
}

export function formatTokens(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back for sandboxed / cross-origin iframes without clipboard-write permission
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
