import { useState } from 'react';
import {
  Sparkles,
  Loader2,
  CheckCircle2,
  Clock,
  AlertCircle,
  Terminal,
  ShieldAlert,
  Copy,
  Check,
  BookOpen,
  RotateCcw,
} from 'lucide-react';
import type { InvestigationItem, RunbookItem } from '../../types';
import { ModelBadge } from '../common/Badges';
import { DiffViewer } from '../common/DiffViewer';
import { copyToClipboard, formatTokens, formatUsd, timeAgo } from '../../lib/format';

export function InvestigationPanel({
  investigations,
  matchedRunbook,
  canWrite,
  onTrigger,
  triggering,
}: {
  investigations: InvestigationItem[];
  matchedRunbook: RunbookItem | null;
  canWrite: boolean;
  onTrigger: () => void;
  triggering: boolean;
}) {
  const [copiedCmd, setCopiedCmd] = useState<number | null>(null);
  const latest = investigations[0];

  const copyCmd = async (cmd: string, idx: number) => {
    const ok = await copyToClipboard(cmd);
    if (ok) {
      setCopiedCmd(idx);
      setTimeout(() => setCopiedCmd(null), 1600);
    }
  };

  if (!latest) {
    return (
      <div className="card p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-gold-300/10 border border-gold-300/25 flex items-center justify-center mx-auto">
          <Sparkles className="w-6 h-6 text-accent" />
        </div>
        <div className="max-w-md mx-auto">
          <h3 className="text-base font-semibold text-ink">Run 3-Tier GPT-5.6 Root-Cause Investigation</h3>
          <p className="text-xs text-inkMuted mt-1.5 leading-relaxed">
            Routes alert triage to <span className="text-gold-300 font-mono">Luna</span>, runbook &amp; deploy correlation
            to <span className="text-emerald-400 font-mono">Terra</span>, and deep git-diff patch synthesis to{' '}
            <span className="text-amber-400 font-mono">Sol</span> — streaming every step live.
          </p>
        </div>
        <button onClick={onTrigger} disabled={!canWrite || triggering} className="btn-primary">
          {triggering ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {triggering ? 'Queueing Pipeline...' : 'Launch AI Investigation'}
        </button>
      </div>
    );
  }

  const savingsUsd = Math.max(0, latest.all_sol_baseline_cost_usd - latest.total_cost_usd);
  const savingsPct =
    latest.all_sol_baseline_cost_usd > 0 ? Math.round((savingsUsd / latest.all_sol_baseline_cost_usd) * 100) : 0;
  const isRunning = latest.status === 'running' || latest.status === 'queued';

  return (
    <div className="space-y-4">
      {/* Header summary bar */}
      <div className="card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
              latest.status === 'completed'
                ? 'bg-emerald-500/12 text-emerald-400 border-emerald-500/30'
                : latest.status === 'failed'
                  ? 'bg-rose-500/12 text-rose-400 border-rose-500/30'
                  : 'bg-gold-300/12 text-accent border-gold-300/30'
            }`}
          >
            {isRunning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : latest.status === 'completed' ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5" />
            )}
            {isRunning ? 'Pipeline Running Live...' : `Investigation ${latest.status}`}
          </span>
          <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-subtle border border-line text-inkMuted uppercase">
            {latest.mode} mode
          </span>
          <span className="text-xs text-inkFaint">
            Triggered by {latest.triggered_by} · {timeAgo(latest.created_at)}
          </span>
        </div>

        <div className="flex items-center gap-3">
          {latest.status === 'completed' && (
            <div className="hidden sm:flex items-center gap-3 text-xs font-mono tabular-nums text-inkMuted">
              <span>{formatTokens(latest.total_tokens)} tok</span>
              <span>{(latest.latency_ms / 1000).toFixed(1)}s</span>
              <span className="text-emerald-400">
                {formatUsd(latest.total_cost_usd)} {savingsPct > 0 ? `(-${savingsPct}% vs All-Sol)` : ''}
              </span>
            </div>
          )}
          <button
            onClick={onTrigger}
            disabled={!canWrite || isRunning || triggering}
            className="btn-secondary text-xs py-1.5 px-3"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Re-run
          </button>
        </div>
      </div>

      {/* 3-Stage Pipeline Stepper */}
      <div className="grid grid-cols-1 gap-3">
        {latest.steps.map((step, i) => {
          const active = step.status === 'running';
          const done = step.status === 'completed';
          const failed = step.status === 'failed';
          return (
            <div
              key={step.stage}
              className={`rounded-xl border p-4 transition-all ${
                active
                  ? 'bg-gold-300/[0.04] border-gold-300/40 shadow-glow'
                  : done
                    ? 'bg-panel border-line'
                    : failed
                      ? 'bg-rose-500/[0.04] border-rose-500/35'
                      : 'bg-surface/60 border-line opacity-65'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="w-6 h-6 rounded-full bg-subtle border border-line flex items-center justify-center text-[11px] font-mono text-inkMuted">
                    {active ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                    ) : done ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    ) : failed ? (
                      <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
                    ) : (
                      <Clock className="w-3 h-3 text-inkFaint" />
                    )}
                  </span>
                  <span className="text-sm font-semibold text-ink">
                    Stage {i + 1}: {step.label}
                  </span>
                  <ModelBadge tier={step.tier} effort={step.reasoningEffort} />
                  {step.fallbackFrom && (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-400 border border-amber-500/25">
                      fallback from {step.fallbackFrom}
                    </span>
                  )}
                </div>

                {done && (
                  <div className="flex items-center gap-3 text-[11px] font-mono text-inkFaint tabular-nums">
                    <span>{formatTokens(step.tokens ?? 0)} tok</span>
                    {(step.reasoningTokens ?? 0) > 0 && <span>({step.reasoningTokens} reasoning)</span>}
                    <span>{step.latencyMs ?? 0}ms</span>
                    <span className="text-inkMuted">{formatUsd(step.costUsd ?? 0)}</span>
                  </div>
                )}
              </div>

              {step.summary && <p className="text-sm text-ink mt-3 leading-relaxed">{step.summary}</p>}
              {step.findings && step.findings.length > 0 && (
                <ul className="mt-2.5 space-y-1.5">
                  {step.findings.map((f, fi) => (
                    <li key={fi} className="text-xs text-inkMuted flex items-start gap-2 leading-relaxed">
                      <span className="text-accent mt-1">•</span>
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      {/* Final Synthesis: Root Cause, Rollback, Patch, Security, Matched Runbook */}
      {latest.status === 'completed' && latest.root_cause_hypothesis && (
        <div className="space-y-4">
          <div className="card p-5 border-emerald-500/25 bg-gradient-to-br from-emerald-500/[0.04] to-transparent">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <span className="label-xs text-emerald-400">Verified Root-Cause Hypothesis</span>
              {latest.confidence_score !== null && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-inkMuted">Confidence</span>
                  <div className="w-24 h-1.5 rounded-full bg-subtle overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 rounded-full"
                      style={{ width: `${Math.round(latest.confidence_score * 100)}%` }}
                    />
                  </div>
                  <span className="font-mono text-xs font-semibold text-emerald-400 tabular-nums">
                    {Math.round(latest.confidence_score * 100)}%
                  </span>
                </div>
              )}
            </div>
            <p className="text-sm text-ink leading-relaxed">{latest.root_cause_hypothesis}</p>
            {latest.impact_summary && (
              <p className="text-xs text-inkMuted mt-3 pt-3 border-t border-line">
                <strong className="text-ink font-medium">Blast Impact:</strong> {latest.impact_summary}
              </p>
            )}
          </div>

          {latest.rollback_commands.length > 0 && (
            <div className="card p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-accent" />
                <h4 className="text-sm font-semibold text-ink">Recommended Mitigation &amp; Rollback Commands</h4>
              </div>
              <div className="space-y-2">
                {latest.rollback_commands.map((cmd, idx) => (
                  <div
                    key={idx}
                    className="flex items-start justify-between gap-3 p-3 rounded-lg bg-surface border border-line font-mono text-xs text-ink dark:text-gold-100"
                  >
                    <code className="break-all leading-relaxed">$ {cmd}</code>
                    <button
                      onClick={() => void copyCmd(cmd, idx)}
                      className="text-inkFaint hover:text-ink shrink-0 p-1 rounded hover:bg-panelHover"
                      title="Copy command"
                    >
                      {copiedCmd === idx ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {latest.code_patch && (
            <DiffViewer diff={latest.code_patch} filePath={latest.patch_file_path} label="Suggested Fix · GPT-5.6 Sol" />
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {latest.security_notes && (
              <div className="card p-4 border-amber-500/25">
                <div className="flex items-center gap-2 mb-2">
                  <ShieldAlert className="w-4 h-4 text-amber-400" />
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                    Security &amp; Regression Audit
                  </h4>
                </div>
                <p className="text-xs text-inkMuted leading-relaxed">{latest.security_notes}</p>
              </div>
            )}

            {matchedRunbook && (
              <div className="card p-4 border-gold-300/25">
                <div className="flex items-center gap-2 mb-2">
                  <BookOpen className="w-4 h-4 text-accent" />
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-accent">Matched Runbook</h4>
                </div>
                <p className="text-sm font-medium text-ink">{matchedRunbook.title}</p>
                <p className="text-xs text-inkMuted mt-1">{matchedRunbook.summary}</p>
                <p className="text-[11px] font-mono text-inkFaint mt-2">
                  {matchedRunbook.steps.length} steps · Used {matchedRunbook.times_used}× previously
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
