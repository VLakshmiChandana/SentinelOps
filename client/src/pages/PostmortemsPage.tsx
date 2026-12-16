import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, CheckCircle2, Circle, Clock } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { ActionItem, PostmortemItem } from '../types';
import { SeverityBadge } from '../components/common/Badges';

export function PostmortemsPage() {
  const { canWrite } = useAuth();
  const { toast } = useToast();
  const [postmortems, setPostmortems] = useState<PostmortemItem[]>([]);
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await api.get<{ postmortems: PostmortemItem[]; actionItems: ActionItem[] }>('/api/v1/postmortems');
      setPostmortems(res.postmortems);
      setActionItems(res.actionItems);
    } catch (err) {
      setError((err as Error).message || 'Could not load postmortems');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cycleAction = async (item: ActionItem) => {
    if (!canWrite) return;
    const next = item.status === 'open' ? 'in_progress' : item.status === 'in_progress' ? 'done' : 'open';
    try {
      await api.patch(`/api/v1/action-items/${item.id}`, { status: next });
      toast({ kind: 'info', title: `Action item marked ${next.replace('_', ' ')}` });
      await load();
    } catch (err) {
      toast({ kind: 'error', title: 'Update failed', description: (err as Error).message });
    }
  };

  const setPmStatus = async (id: string, status: 'draft' | 'in_review' | 'published') => {
    try {
      await api.patch(`/api/v1/postmortems/${id}`, { status });
      toast({ kind: 'success', title: `Postmortem status → ${status.replace('_', ' ')}` });
      await load();
    } catch (err) {
      toast({ kind: 'error', title: 'Update failed', description: (err as Error).message });
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">Postmortems &amp; Action Items</h1>
        <p className="text-xs text-inkMuted mt-0.5">
          Blameless incident reviews drafted by GPT-5.6 Terra and tracked engineering follow-ups.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Postmortems List */}
        <div className="xl:col-span-7 space-y-4">
          {error ? (
            <div className="card p-10 text-center space-y-2">
              <p className="text-xs text-inkMuted">{error}</p>
              <button onClick={() => void load()} className="btn-primary text-xs">Retry</button>
            </div>
          ) : loading ? (
            <div className="h-48 card animate-pulse" />
          ) : postmortems.length === 0 ? (
            <div className="card p-10 text-center text-xs text-inkMuted">
              <FileText className="w-8 h-8 mx-auto mb-2 text-inkFaint" />
              No postmortems yet. Open any incident and click &ldquo;Draft with GPT-5.6 Terra&rdquo;.
            </div>
          ) : (
            postmortems.map((pm) => (
              <div key={pm.id} className="card p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    {pm.severity && <SeverityBadge severity={pm.severity} />}
                    <Link to={`/incidents/${pm.incident_key}`} className="font-mono text-xs text-accent hover:underline">
                      {pm.incident_key}
                    </Link>
                    {pm.service_name && <span className="text-xs text-inkFaint">· {pm.service_name}</span>}
                  </div>
                  <select
                    disabled={!canWrite}
                    value={pm.status}
                    onChange={(e) => void setPmStatus(pm.id, e.target.value as PostmortemItem['status'])}
                    className="input-field w-auto text-[11px] py-1 px-2"
                  >
                    <option value="draft">Draft</option>
                    <option value="in_review">In Review</option>
                    <option value="published">Published</option>
                  </select>
                </div>
                <Link to={`/incidents/${pm.incident_key}`} className="block text-base font-semibold text-ink hover:text-accent">
                  {pm.title}
                </Link>
                <p className="text-xs text-inkMuted leading-relaxed">{pm.executive_summary}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <div className="p-3 rounded-lg bg-surface border border-line">
                    <div className="label-xs mb-1">Key Lessons</div>
                    <ul className="space-y-1 text-[11px] text-inkMuted">
                      {pm.lessons_learned.slice(0, 2).map((l, i) => (
                        <li key={i}>• {l}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="p-3 rounded-lg bg-surface border border-line flex flex-col justify-center">
                    <div className="label-xs">Follow-Up Progress</div>
                    <div className="text-lg font-mono font-semibold text-ink mt-1">
                      {pm.action_done ?? 0} / {pm.action_total ?? 0}{' '}
                      <span className="text-xs text-inkFaint font-normal">completed</span>
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Action Items Tracker */}
        <div className="xl:col-span-5 card overflow-hidden">
          <div className="px-4 py-3 border-b border-line">
            <h2 className="text-sm font-semibold text-ink">Action Items ({actionItems.filter((a) => a.status !== 'done').length} open)</h2>
            <p className="text-[11px] text-inkFaint">Click an item icon to cycle Open → In Progress → Done</p>
          </div>
          <div className="divide-y divide-line">
            {actionItems.length === 0 && !loading ? (
              <div className="p-8 text-center text-xs text-inkMuted">No follow-up action items yet.</div>
            ) : (
            actionItems.map((a) => {
              const Icon = a.status === 'done' ? CheckCircle2 : a.status === 'in_progress' ? Clock : Circle;
              const cls = a.status === 'done' ? 'text-emerald-400' : a.status === 'in_progress' ? 'text-amber-400' : 'text-inkFaint';
              return (
                <div key={a.id} className="px-4 py-3 flex items-start gap-3 hover:bg-panelHover">
                  <button onClick={() => void cycleAction(a)} disabled={!canWrite} className={`mt-0.5 ${cls} disabled:opacity-50`}>
                    <Icon className="w-4 h-4" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className={`text-xs font-medium ${a.status === 'done' ? 'line-through text-inkFaint' : 'text-ink'}`}>
                      {a.title}
                    </p>
                    <div className="flex items-center gap-2 mt-1 text-[10px] font-mono text-inkFaint">
                      <span className="text-accent">{a.incident_key}</span>
                      <span>· {a.owner_name}</span>
                      <span className="uppercase">· {a.priority}</span>
                    </div>
                  </div>
                </div>
              );
            })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
