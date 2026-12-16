import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Search, Plus, Loader2, Filter } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { IncidentItem, ServiceItem, Severity } from '../types';
import { SeverityBadge, StatusBadge } from '../components/common/Badges';
import { Modal } from '../components/common/Modal';
import { formatSlaCountdown, initials, timeAgo } from '../lib/format';

export function IncidentsPage() {
  const { sseVersion, canWrite } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [incidents, setIncidents] = useState<IncidentItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('all');
  const [severity, setSeverity] = useState('all');
  const [q, setQ] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ title: '', severity: 'P1' as Severity, serviceSlug: '', message: '', stackTrace: '' });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (status !== 'all') qs.set('status', status);
      if (severity !== 'all') qs.set('severity', severity);
      if (q.trim()) qs.set('q', q.trim());
      const res = await api.get<{ incidents: IncidentItem[] }>(`/api/v1/incidents?${qs.toString()}`);
      setIncidents(res.incidents);
    } catch (err) {
      setError((err as Error).message || 'Could not load incidents');
    } finally {
      setLoading(false);
    }
  }, [status, severity, q]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 120);
    return () => clearTimeout(t);
  }, [load, sseVersion]);

  useEffect(() => {
    api
      .get<{ services: ServiceItem[] }>('/api/v1/services/topology')
      .then((d) => {
        setServices(d.services);
        setForm((prev) => (prev.serviceSlug ? prev : { ...prev, serviceSlug: d.services[0]?.slug || '' }));
      })
      .catch(() => {});
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        serviceSlug: form.serviceSlug || undefined,
      };
      const res = await api.post<{ incident: IncidentItem }>('/api/v1/incidents', payload);
      toast({ kind: 'success', title: `Declared ${res.incident.incident_key}` });
      setCreateOpen(false);
      setForm({ title: '', severity: 'P1', serviceSlug: services[0]?.slug || '', message: '', stackTrace: '' });
      navigate(`/incidents/${res.incident.incident_key}`);
    } catch (err) {
      toast({ kind: 'error', title: 'Could not create incident', description: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Incidents</h1>
          <p className="text-xs text-inkMuted mt-0.5">
            FTS5 full-text search, deduplicated alert counts, and real-time SLA enforcement.
          </p>
        </div>
        <button
          onClick={() => setCreateOpen(true)}
          disabled={!canWrite}
          title={!canWrite ? 'On-Call or Admin role required' : undefined}
          className="btn-primary text-xs"
        >
          <Plus className="w-4 h-4" />
          Declare Incident
        </button>
      </div>

      {/* Filters */}
      <div className="card p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-inkFaint absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search key, title, root cause, tags..."
            className="input-field pl-9"
          />
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <Filter className="w-3.5 h-3.5 text-inkFaint mr-1" />
          {['all', 'active', 'triggered', 'acknowledged', 'investigating', 'mitigated', 'resolved'].map((s) => (
            <button
              key={s}
              onClick={() => setStatus(s)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors ${
                status === s ? 'bg-gold-300/15 text-accent border border-gold-300/30' : 'text-inkMuted hover:bg-subtle border border-transparent'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
        <select value={severity} onChange={(e) => setSeverity(e.target.value)} className="input-field w-auto text-xs">
          <option value="all">All Severities</option>
          <option value="P0">P0 Critical</option>
          <option value="P1">P1 High</option>
          <option value="P2">P2 Medium</option>
          <option value="P3">P3 Low</option>
        </select>
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line bg-surface/70 label-xs">
                <th className="py-2.5 px-4">Incident</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Service</th>
                <th className="py-2.5 px-3">Alerts</th>
                <th className="py-2.5 px-3">Resolve SLA</th>
                <th className="py-2.5 px-3">Owner</th>
                <th className="py-2.5 px-4 text-right">Opened</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-sm">
              {error ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center space-y-2">
                    <p className="text-xs text-inkMuted">{error}</p>
                    <button onClick={() => void load()} className="btn-primary text-xs">Retry</button>
                  </td>
                </tr>
              ) : loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-xs text-inkMuted">
                    Loading incidents...
                  </td>
                </tr>
              ) : incidents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-xs text-inkMuted">
                    No incidents match your filter.
                  </td>
                </tr>
              ) : (
                incidents.map((inc) => {
                  const sla = formatSlaCountdown(inc.sla_resolve_due_at, inc.resolved_at);
                  return (
                    <tr key={inc.id} className="hover:bg-panelHover transition-colors">
                      <td className="py-3 px-4 max-w-md">
                        <Link to={`/incidents/${inc.incident_key}`} className="block group">
                          <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                            <SeverityBadge severity={inc.severity} pulse={inc.severity === 'P0' && inc.status !== 'resolved'} />
                            <span className="font-mono text-xs text-accent group-hover:underline">{inc.incident_key}</span>
                            {inc.reference_label && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gold-300/12 text-gold-700 dark:text-gold-300 border border-gold-300/30">
                                {inc.reference_label}
                              </span>
                            )}
                            {inc.confidence_score !== null && (
                              <span className="text-[10px] font-mono text-sage-600 dark:text-sage-300 bg-sage-400/12 px-1.5 py-0.5 rounded">
                                AI {Math.round(inc.confidence_score * 100)}%
                              </span>
                            )}
                          </div>
                          <div className="text-sm font-medium text-ink truncate">{inc.title}</div>
                        </Link>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <StatusBadge status={inc.status} />
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-inkMuted whitespace-nowrap">
                        {inc.service_slug || '—'}
                      </td>
                      <td className="py-3 px-3 font-mono text-xs tabular-nums whitespace-nowrap">
                        <span className="text-ink">{inc.alert_count}</span>
                        {inc.dedup_saved_count > 0 && (
                          <span className="text-emerald-400 ml-1">(-{inc.dedup_saved_count})</span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-xs whitespace-nowrap tabular-nums">
                        <span className={sla.breached ? 'text-rose-400' : sla.urgent ? 'text-amber-400' : 'text-inkMuted'}>
                          {sla.label}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {inc.assignee_name ? (
                          <div className="flex items-center gap-2">
                            <span
                              className="w-5 h-5 rounded-full text-[9px] font-semibold text-mocha-950 flex items-center justify-center"
                              style={{ backgroundColor: inc.assignee_color || '#C99B49' }}
                            >
                              {initials(inc.assignee_name)}
                            </span>
                            <span className="text-xs text-inkMuted">{inc.assignee_name.split(' ')[0]}</span>
                          </div>
                        ) : (
                          <span className="text-xs text-inkFaint">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right text-xs text-inkFaint whitespace-nowrap">
                        {timeAgo(inc.created_at)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Manual Incident Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Declare New Incident" maxWidth="max-w-lg">
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-3.5">
          <div>
            <label className="label-xs block mb-1">Incident Title</label>
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g., Elevated 502 errors from Checkout API"
              className="input-field"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-xs block mb-1">Severity</label>
              <select
                value={form.severity}
                onChange={(e) => setForm({ ...form, severity: e.target.value as Severity })}
                className="input-field"
              >
                <option value="P0">P0 — Critical (5m ack SLA)</option>
                <option value="P1">P1 — High (15m ack SLA)</option>
                <option value="P2">P2 — Medium (60m ack SLA)</option>
                <option value="P3">P3 — Low (4h ack SLA)</option>
              </select>
            </div>
            <div>
              <label className="label-xs block mb-1">Affected Service</label>
              <select
                value={form.serviceSlug}
                onChange={(e) => setForm({ ...form, serviceSlug: e.target.value })}
                className="input-field"
              >
                <option value="">General / Unassigned</option>
                {services.map((s) => (
                  <option key={s.id} value={s.slug}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="label-xs block mb-1">Summary / Error Message</label>
            <textarea
              required
              rows={3}
              value={form.message}
              onChange={(e) => setForm({ ...form, message: e.target.value })}
              className="input-field resize-none"
            />
          </div>
          <div>
            <label className="label-xs block mb-1">Stack Trace / Log Snippet (Optional)</label>
            <textarea
              rows={3}
              value={form.stackTrace}
              onChange={(e) => setForm({ ...form, stackTrace: e.target.value })}
              className="input-field font-mono text-xs resize-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Declare Incident
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
