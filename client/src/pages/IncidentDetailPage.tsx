import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Sparkles,
  BellRing,
  GitCommitHorizontal,
  History,
  FileText,
  Radio,
  Send,
  Loader2,
  RotateCcw,
  Clock,
  CheckCircle2,
  Download,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type {
  AlertItem,
  DeploymentItem,
  IncidentItem,
  IncidentStatus,
  InvestigationItem,
  PostmortemItem,
  RunbookItem,
  Severity,
  StatusUpdateItem,
  TimelineEvent,
  WorkspaceUser,
} from '../types';
import { SeverityBadge, StatusBadge } from '../components/common/Badges';
import { InvestigationPanel } from '../components/incidents/InvestigationPanel';
import { DiffViewer } from '../components/common/DiffViewer';
import { StatusUpdateModal } from '../components/incidents/StatusUpdateModal';
import { formatSlaCountdown, formatTimestamp, timeAgo } from '../lib/format';

interface DetailPayload {
  incident: IncidentItem;
  allowedTransitions: IncidentStatus[];
  alerts: AlertItem[];
  timeline: TimelineEvent[];
  investigations: InvestigationItem[];
  deployments: DeploymentItem[];
  suspectDeployment: DeploymentItem | null;
  matchedRunbook: RunbookItem | null;
  postmortem: PostmortemItem | null;
  statusUpdates: StatusUpdateItem[];
}

const LIFECYCLE: IncidentStatus[] = ['triggered', 'acknowledged', 'investigating', 'mitigated', 'resolved'];

export function IncidentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { sseVersion, canWrite } = useAuth();
  const { toast } = useToast();

  const [data, setData] = useState<DetailPayload | null>(null);
  const [users, setUsers] = useState<WorkspaceUser[]>([]);
  const [tab, setTab] = useState<'ai' | 'alerts' | 'diffs' | 'timeline' | 'postmortem'>('ai');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusModalOpen, setStatusModalOpen] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setError(null);
    try {
      const res = await api.get<DetailPayload>(`/api/v1/incidents/${encodeURIComponent(id)}`);
      setData(res);
    } catch (err) {
      setError((err as Error).message || 'Could not load incident');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    setData(null);
    setError(null);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load, sseVersion]);

  // Also gently poll while an investigation is running in case SSE proxy delays a frame
  const isInvRunning = data?.investigations[0]?.status === 'running' || data?.investigations[0]?.status === 'queued';
  useEffect(() => {
    if (!isInvRunning) return;
    const t = setInterval(() => void load(), 1200);
    return () => clearInterval(t);
  }, [isInvRunning, load]);

  useEffect(() => {
    api
      .get<{ users: WorkspaceUser[] }>('/api/v1/users')
      .then((d) => setUsers(d.users))
      .catch(() => {});
  }, []);

  if (error && !data) {
    return (
      <div className="card p-10 text-center space-y-3">
        <p className="text-sm font-semibold text-ink">Unable to load War Room</p>
        <p className="text-xs text-inkMuted">{error}</p>
        <div className="flex items-center justify-center gap-2">
          <button onClick={() => void load()} className="btn-primary text-xs">Retry</button>
          <Link to="/incidents" className="btn-secondary text-xs">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Incidents
          </Link>
        </div>
      </div>
    );
  }

  if (loading || !data) {
    return <div className="p-10 text-center text-sm text-inkMuted animate-pulse">Loading War Room...</div>;
  }

  const { incident, allowedTransitions, alerts, timeline, investigations, deployments, suspectDeployment, matchedRunbook, postmortem } = data;
  const ackSla = formatSlaCountdown(incident.sla_ack_due_at, incident.acknowledged_at);
  const resSla = formatSlaCountdown(incident.sla_resolve_due_at, incident.resolved_at);
  const currentIdx = LIFECYCLE.indexOf(incident.status);

  const transition = async (next: IncidentStatus) => {
    setBusyAction(`tr-${next}`);
    try {
      await api.post(`/api/v1/incidents/${incident.id}/transition`, { status: next });
      toast({ kind: 'success', title: `${incident.incident_key} → ${next}` });
      await load();
    } catch (err) {
      toast({ kind: 'error', title: 'Transition rejected', description: (err as Error).message });
    } finally {
      setBusyAction(null);
    }
  };

  const updateMeta = async (patch: { severity?: Severity; assigneeId?: string | null }) => {
    try {
      await api.patch(`/api/v1/incidents/${incident.id}`, patch);
      toast({ kind: 'info', title: 'Incident updated' });
      await load();
    } catch (err) {
      toast({ kind: 'error', title: 'Update failed', description: (err as Error).message });
    }
  };

  const runInvestigation = async () => {
    setBusyAction('inv');
    try {
      await api.post(`/api/v1/incidents/${incident.id}/investigate`);
      toast({ kind: 'info', title: 'AI investigation queued', description: 'Streaming Luna → Terra → Sol pipeline...' });
      setTab('ai');
      setTimeout(() => void load(), 450);
    } catch (err) {
      toast({ kind: 'error', title: 'Could not start investigation', description: (err as Error).message });
    } finally {
      setBusyAction(null);
    }
  };

  const generatePm = async () => {
    setBusyAction('pm');
    try {
      await api.post(`/api/v1/incidents/${incident.id}/postmortem`);
      toast({ kind: 'success', title: 'Blameless postmortem generated', description: 'Drafted by GPT-5.6 Terra with action items.' });
      await load();
    } catch (err) {
      toast({ kind: 'error', title: 'Generation failed', description: (err as Error).message });
    } finally {
      setBusyAction(null);
    }
  };

  const addNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!note.trim()) return;
    setBusyAction('note');
    try {
      await api.post(`/api/v1/incidents/${incident.id}/notes`, { message: note.trim() });
      setNote('');
      await load();
    } catch (err) {
      toast({ kind: 'error', title: 'Failed to post note', description: (err as Error).message });
    } finally {
      setBusyAction(null);
    }
  };

  const rollbackDeploy = async (deploymentId: string, sha: string) => {
    setBusyAction('rb');
    try {
      await api.post(`/api/v1/incidents/${incident.id}/rollback`, { deploymentId });
      toast({ kind: 'success', title: `Rollback recorded for ${sha}`, description: 'Logged in immutable audit timeline.' });
      await load();
    } catch (err) {
      toast({ kind: 'error', title: 'Rollback failed', description: (err as Error).message });
    } finally {
      setBusyAction(null);
    }
  };

  const downloadPmMarkdown = () => {
    if (!postmortem) return;
    const md = `# ${postmortem.title}\n\n## Executive Summary\n${postmortem.executive_summary}\n\n## Root Cause\n${postmortem.root_cause}\n\n## Impact\n${postmortem.impact_details}\n\n## Detection\n${postmortem.detection_notes}\n\n## Timeline\n${postmortem.timeline_markdown}\n\n## What Went Well\n${postmortem.what_went_well.map((x) => `- ${x}`).join('\n')}\n\n## What Went Wrong\n${postmortem.what_went_wrong.map((x) => `- ${x}`).join('\n')}\n\n## Lessons Learned\n${postmortem.lessons_learned.map((x) => `- ${x}`).join('\n')}\n`;
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${incident.incident_key}-postmortem.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Breadcrumb & Header */}
      <div className="space-y-3">
        <Link to="/incidents" className="inline-flex items-center gap-1.5 text-xs text-inkMuted hover:text-ink">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Incidents
        </Link>

        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <SeverityBadge severity={incident.severity} pulse={incident.severity === 'P0' && incident.status !== 'resolved'} />
              <span className="font-mono text-sm font-semibold text-accent">{incident.incident_key}</span>
              <StatusBadge status={incident.status} />
              {incident.service_name && (
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-subtle border border-line text-inkMuted">
                  {incident.service_name}
                </span>
              )}
              {incident.region_code && (
                <span className="font-mono text-[10.5px] px-2 py-0.5 rounded bg-subtle border border-line text-inkMuted">
                  {incident.region_code}
                </span>
              )}
              {incident.reference_label && incident.reference_url && (
                <a
                  href={incident.reference_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[10.5px] font-mono px-2 py-0.5 rounded bg-gold-300/12 text-gold-700 dark:text-gold-300 border border-gold-300/35 hover:underline"
                >
                  {incident.reference_label} ↗
                </a>
              )}
              {incident.is_simulated === 1 && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-burnt-500/15 text-burnt-700 dark:text-burnt-300 border border-burnt-500/30">
                  REPLAY
                </span>
              )}
            </div>
            <h1 className="text-xl lg:text-2xl font-semibold tracking-tight text-ink leading-snug">{incident.title}</h1>
            <p className="text-xs text-inkMuted">
              Opened {formatTimestamp(incident.created_at)} ({timeAgo(incident.created_at)}) · {incident.alert_count} alerts
              ({incident.dedup_saved_count} duplicates suppressed)
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button onClick={() => setStatusModalOpen(true)} disabled={!canWrite} className="btn-secondary text-xs">
              <Radio className="w-3.5 h-3.5 text-accent" />
              Post Status Update
            </button>
            <button onClick={() => void runInvestigation()} disabled={!canWrite || busyAction === 'inv' || isInvRunning} className="btn-primary text-xs">
              {busyAction === 'inv' || isInvRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              {isInvRunning ? 'Investigating...' : 'Run AI Investigation'}
            </button>
          </div>
        </div>

        {/* Strict State-Machine Lifecycle Stepper */}
        <div className="card p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {LIFECYCLE.map((st, idx) => {
              const active = st === incident.status;
              const passed = idx < currentIdx && incident.status !== 'triggered';
              const allowed = allowedTransitions.includes(st);
              return (
                <button
                  key={st}
                  disabled={!canWrite || !allowed || busyAction !== null}
                  onClick={() => void transition(st)}
                  title={active ? 'Current status' : allowed ? `Transition to ${st}` : `Illegal transition from ${incident.status}`}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors border ${
                    active
                      ? 'bg-gold-400 text-mocha-950 border-gold-300 font-semibold'
                      : allowed && canWrite
                        ? 'bg-surface hover:bg-panelHover text-ink border-line hover:border-gold-300/40'
                        : passed
                          ? 'bg-emerald-500/8 text-emerald-400/80 border-emerald-500/20 opacity-80'
                          : 'bg-surface/40 text-inkFaint border-line opacity-45 cursor-not-allowed'
                  }`}
                >
                  {idx + 1}. {st}
                </button>
              );
            })}
          </div>
          <span className="text-[10px] font-mono text-inkFaint uppercase">State Machine Guarded</span>
        </div>
      </div>

      {/* Main Split: Tabs + Right Metadata Rail */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left Workspace */}
        <div className="xl:col-span-8 space-y-4 min-w-0">
          <div className="flex items-center gap-1 border-b border-line overflow-x-auto">
            {[
              { id: 'ai', label: 'AI Investigation', Icon: Sparkles, count: investigations.length },
              { id: 'alerts', label: 'Alerts & Logs', Icon: BellRing, count: alerts.length },
              { id: 'diffs', label: 'Deploy Diffs', Icon: GitCommitHorizontal, count: deployments.length },
              { id: 'timeline', label: 'Audit Timeline', Icon: History, count: timeline.length },
              { id: 'postmortem', label: 'Postmortem', Icon: FileText, count: postmortem ? 1 : 0 },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id as typeof tab)}
                className={`flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  tab === t.id
                    ? 'border-gold-300 text-accent'
                    : 'border-transparent text-inkMuted hover:text-ink'
                }`}
              >
                <t.Icon className="w-3.5 h-3.5" />
                {t.label}
                <span className="font-mono text-[10px] px-1.5 py-0.2 rounded-full bg-subtle text-inkFaint">
                  {t.count}
                </span>
              </button>
            ))}
          </div>

          {tab === 'ai' && (
            <InvestigationPanel
              investigations={investigations}
              matchedRunbook={matchedRunbook}
              canWrite={canWrite}
              onTrigger={() => void runInvestigation()}
              triggering={busyAction === 'inv'}
            />
          )}

          {tab === 'alerts' && (
            <div className="space-y-3">
              {alerts.map((a) => (
                <div key={a.id} className="card p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <SeverityBadge severity={a.severity} />
                      <span className="font-mono text-[11px] uppercase px-2 py-0.5 rounded bg-subtle text-inkMuted">
                        {a.source}
                      </span>
                      <span className="font-mono text-[11px] text-emerald-400">×{a.occurrence_count} occurrences</span>
                    </div>
                    <span className="text-[11px] text-inkFaint font-mono">last seen {timeAgo(a.last_seen_at)}</span>
                  </div>
                  <h3 className="text-sm font-semibold text-ink">{a.title}</h3>
                  <p className="text-xs text-inkMuted leading-relaxed">{a.message}</p>
                  {a.stack_trace && (
                    <pre className="p-3 rounded-lg bg-surface border border-line font-mono text-[11px] text-rose-400/90 overflow-x-auto leading-relaxed">
                      {a.stack_trace}
                    </pre>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {Object.entries(a.labels).map(([k, v]) => (
                      <span key={k} className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-subtle border border-line text-inkFaint">
                        {k}={String(v)}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'diffs' && (
            <div className="space-y-4">
              {deployments.length === 0 ? (
                <div className="card p-8 text-center text-xs text-inkMuted">No recent deployments recorded for this service.</div>
              ) : (
                deployments.map((d) => {
                  const isSuspect = suspectDeployment?.id === d.id;
                  return (
                    <div key={d.id} className={`card p-4 space-y-3 ${isSuspect ? 'border-rose-500/40' : ''}`}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-semibold text-accent">{d.commit_sha}</span>
                            {isSuspect && (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-500/30 font-semibold">
                                SUSPECT COMMIT
                              </span>
                            )}
                            {d.status === 'rolled_back' && (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/15 text-amber-400">
                                ROLLED BACK
                              </span>
                            )}
                            <span className="text-xs text-inkFaint">by {d.author_name} · {timeAgo(d.deployed_at)}</span>
                          </div>
                          <h3 className="text-sm font-medium text-ink mt-1">{d.commit_message}</h3>
                          <p className="text-xs text-inkMuted mt-0.5">{d.diff_summary}</p>
                        </div>
                        {d.status !== 'rolled_back' && (
                          <button
                            onClick={() => void rollbackDeploy(d.id, d.commit_sha)}
                            disabled={!canWrite || busyAction === 'rb'}
                            className="btn-danger text-xs py-1.5 px-3"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Rollback
                          </button>
                        )}
                      </div>
                      {d.diff_patch && <DiffViewer diff={d.diff_patch} filePath={d.files_changed[0] || 'commit.diff'} />}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === 'timeline' && (
            <div className="card p-4 space-y-4">
              <div className="space-y-3 relative before:absolute before:left-[11px] before:top-2 before:bottom-2 before:w-px before:bg-line">
                {timeline.map((ev) => {
                  const dot =
                    ev.actor_type === 'ai'
                      ? 'bg-amber-400'
                      : ev.actor_type === 'webhook'
                        ? 'bg-rose-400'
                        : ev.actor_type === 'system'
                          ? 'bg-gold-300'
                          : 'bg-emerald-400';
                  return (
                    <div key={ev.id} className="relative pl-8">
                      <span className={`absolute left-[7px] top-1.5 w-2.5 h-2.5 rounded-full ring-4 ring-panel ${dot}`} />
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-ink">{ev.actor_name}</span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-subtle text-inkFaint">{ev.event_type}</span>
                        <span className="text-inkFaint font-mono text-[11px]">{formatTimestamp(ev.created_at)}</span>
                      </div>
                      <p className="text-sm text-inkMuted mt-1 leading-relaxed">{ev.message}</p>
                    </div>
                  );
                })}
              </div>

              {canWrite && (
                <form onSubmit={(e) => void addNote(e)} className="pt-3 border-t border-line flex gap-2">
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Append an immutable war-room note to the audit timeline..."
                    className="input-field flex-1"
                  />
                  <button type="submit" disabled={!note.trim() || busyAction === 'note'} className="btn-primary text-xs">
                    {busyAction === 'note' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    Post
                  </button>
                </form>
              )}
            </div>
          )}

          {tab === 'postmortem' && (
            <div className="card p-5 space-y-5">
              {!postmortem ? (
                <div className="text-center py-8 space-y-3">
                  <FileText className="w-8 h-8 text-emerald-400 mx-auto" />
                  <h3 className="text-base font-semibold text-ink">Generate Blameless Postmortem</h3>
                  <p className="text-xs text-inkMuted max-w-md mx-auto">
                    GPT-5.6 Terra synthesizes the immutable timeline, alerts, and verified root cause into a structured
                    postmortem with concrete follow-up action items.
                  </p>
                  <button onClick={() => void generatePm()} disabled={!canWrite || busyAction === 'pm'} className="btn-primary">
                    {busyAction === 'pm' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                    Draft with GPT-5.6 Terra
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                    <div>
                      <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-emerald-500/12 text-emerald-400 border border-emerald-500/25">
                        {postmortem.status}
                      </span>
                      <h3 className="text-lg font-semibold text-ink mt-1.5">{postmortem.title}</h3>
                      <p className="text-xs text-inkFaint mt-0.5">Author: {postmortem.author_name}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button onClick={downloadPmMarkdown} className="btn-secondary text-xs">
                        <Download className="w-3.5 h-3.5" /> Export .md
                      </button>
                      <button onClick={() => void generatePm()} disabled={!canWrite || busyAction === 'pm'} className="btn-secondary text-xs">
                        <RotateCcw className="w-3.5 h-3.5" /> Regenerate
                      </button>
                    </div>
                  </div>
                  <div className="space-y-4 text-sm">
                    <div>
                      <h4 className="label-xs mb-1">Executive Summary</h4>
                      <p className="text-ink leading-relaxed">{postmortem.executive_summary}</p>
                    </div>
                    <div>
                      <h4 className="label-xs mb-1">Root Cause</h4>
                      <p className="text-inkMuted leading-relaxed">{postmortem.root_cause}</p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-3.5 rounded-xl bg-emerald-500/[0.04] border border-emerald-500/20">
                        <h4 className="label-xs text-emerald-400 mb-2">What Went Well</h4>
                        <ul className="space-y-1.5 text-xs text-inkMuted">
                          {postmortem.what_went_well.map((x, i) => (
                            <li key={i}>• {x}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="p-3.5 rounded-xl bg-rose-500/[0.04] border border-rose-500/20">
                        <h4 className="label-xs text-rose-400 mb-2">What Went Wrong</h4>
                        <ul className="space-y-1.5 text-xs text-inkMuted">
                          {postmortem.what_went_wrong.map((x, i) => (
                            <li key={i}>• {x}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                    {postmortem.action_items && postmortem.action_items.length > 0 && (
                      <div>
                        <h4 className="label-xs mb-2">Follow-Up Action Items</h4>
                        <div className="space-y-1.5">
                          {postmortem.action_items.map((a) => (
                            <div key={a.id} className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-surface border border-line text-xs">
                              <span className="flex items-center gap-2 text-ink">
                                <CheckCircle2 className={`w-3.5 h-3.5 ${a.status === 'done' ? 'text-emerald-400' : 'text-inkFaint'}`} />
                                <span className={a.status === 'done' ? 'line-through text-inkFaint' : ''}>{a.title}</span>
                              </span>
                              <span className="font-mono text-[10px] text-inkFaint shrink-0">
                                {a.owner_name} · {a.priority}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Right Metadata Rail */}
        <div className="xl:col-span-4 space-y-4">
          {/* SLA Timers */}
          <div className="card p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-accent" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">SLA Compliance Timers</h3>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-3 rounded-lg bg-surface border border-line">
                <div className="label-xs">Acknowledge</div>
                <div className={`text-xs font-mono font-semibold mt-1 ${ackSla.breached ? 'text-rose-400' : ackSla.urgent ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {ackSla.label}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-surface border border-line">
                <div className="label-xs">Resolution</div>
                <div className={`text-xs font-mono font-semibold mt-1 ${resSla.breached ? 'text-rose-400' : resSla.urgent ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {resSla.label}
                </div>
              </div>
            </div>
          </div>

          {/* Controls */}
          <div className="card p-4 space-y-3.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">Incident Controls</h3>
            <div>
              <label className="label-xs block mb-1">Severity</label>
              <select
                disabled={!canWrite}
                value={incident.severity}
                onChange={(e) => void updateMeta({ severity: e.target.value as Severity })}
                className="input-field text-xs"
              >
                <option value="P0">P0 — Critical</option>
                <option value="P1">P1 — High</option>
                <option value="P2">P2 — Medium</option>
                <option value="P3">P3 — Low</option>
              </select>
            </div>
            <div>
              <label className="label-xs block mb-1">Incident Commander</label>
              <select
                disabled={!canWrite}
                value={incident.assignee_id || ''}
                onChange={(e) => void updateMeta({ assigneeId: e.target.value || null })}
                className="input-field text-xs"
              >
                <option value="">Unassigned</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.role})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-xs block mb-1">Dedup Fingerprint</label>
              <div className="font-mono text-[11px] px-2.5 py-1.5 rounded bg-surface border border-line text-inkFaint break-all">
                {incident.fingerprint}
              </div>
            </div>
            {incident.tags.length > 0 && (
              <div>
                <label className="label-xs block mb-1.5">Tags</label>
                <div className="flex flex-wrap gap-1.5">
                  {incident.tags.map((t) => (
                    <span key={t} className="text-[11px] font-mono px-2 py-0.5 rounded bg-subtle border border-line text-inkMuted">
                      #{t}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Suspect Deploy Quick Card */}
          {suspectDeployment && (
            <div className="card p-4 border-rose-500/30 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="label-xs text-rose-400">Suspect Deployment</span>
                <span className="font-mono text-xs text-accent">{suspectDeployment.commit_sha}</span>
              </div>
              <p className="text-xs font-medium text-ink">{suspectDeployment.commit_message}</p>
              <p className="text-[11px] text-inkFaint">
                by {suspectDeployment.author_name} · {timeAgo(suspectDeployment.deployed_at)}
              </p>
              <div className="flex gap-2 pt-1">
                <button onClick={() => setTab('diffs')} className="btn-secondary text-xs flex-1 py-1.5">
                  View Diff
                </button>
                {suspectDeployment.status !== 'rolled_back' && (
                  <button
                    onClick={() => void rollbackDeploy(suspectDeployment.id, suspectDeployment.commit_sha)}
                    disabled={!canWrite || busyAction === 'rb'}
                    className="btn-danger text-xs flex-1 py-1.5"
                  >
                    Rollback
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <StatusUpdateModal
        open={statusModalOpen}
        onClose={() => setStatusModalOpen(false)}
        incidentId={incident.id}
        incidentKey={incident.incident_key}
        serviceName={incident.service_name}
        onPublished={() => void load()}
      />
    </div>
  );
}
