import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Plus, Search, Trash2, Edit3, Terminal, Copy, Check, Loader2 } from 'lucide-react';
import { api } from '../lib/api';
import { copyToClipboard } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { RunbookItem, ServiceItem } from '../types';
import { Modal } from '../components/common/Modal';

export function RunbooksPage() {
  const { canWrite, isAdmin } = useAuth();
  const { toast } = useToast();
  const [runbooks, setRunbooks] = useState<RunbookItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<RunbookItem | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    title: '',
    serviceId: '',
    category: 'mitigation',
    severityScope: 'P0,P1',
    summary: '',
    tags: '',
    steps: '',
    commands: '',
  });

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await api.get<{ runbooks: RunbookItem[] }>(`/api/v1/runbooks?q=${encodeURIComponent(q)}`);
      setRunbooks(res.runbooks);
      setSelected((prev) => (prev ? res.runbooks.find((r) => r.id === prev.id) ?? res.runbooks[0] ?? null : res.runbooks[0] ?? null));
    } catch (err) {
      setError((err as Error).message || 'Could not load runbooks');
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 120);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    api
      .get<{ services: ServiceItem[] }>('/api/v1/services/topology')
      .then((d) => setServices(d.services))
      .catch(() => {});
  }, []);

  const openCreate = () => {
    setEditingId(null);
    setForm({ title: '', serviceId: '', category: 'mitigation', severityScope: 'P0,P1', summary: '', tags: '', steps: '', commands: '' });
    setModalOpen(true);
  };

  const openEdit = (rb: RunbookItem) => {
    setEditingId(rb.id);
    setForm({
      title: rb.title,
      serviceId: rb.service_id || '',
      category: rb.category,
      severityScope: rb.severity_scope,
      summary: rb.summary,
      tags: rb.tags.join(', '),
      steps: rb.steps.join('\n'),
      commands: rb.commands.join('\n'),
    });
    setModalOpen(true);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        title: form.title.trim(),
        serviceId: form.serviceId || null,
        category: form.category.trim(),
        severityScope: form.severityScope.trim(),
        summary: form.summary.trim(),
        tags: form.tags.split(',').map((s) => s.trim()).filter(Boolean),
        steps: form.steps.split('\n').map((s) => s.trim()).filter(Boolean),
        commands: form.commands.split('\n').map((s) => s.trim()).filter(Boolean),
      };
      if (editingId) {
        await api.patch(`/api/v1/runbooks/${editingId}`, payload);
        toast({ kind: 'success', title: 'Runbook updated' });
      } else {
        await api.post('/api/v1/runbooks', payload);
        toast({ kind: 'success', title: 'Runbook created' });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      toast({ kind: 'error', title: 'Save failed', description: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await api.delete(`/api/v1/runbooks/${id}`);
      toast({ kind: 'info', title: 'Runbook deleted' });
      setConfirmDeleteId(null);
      setSelected(null);
      await load();
    } catch (err) {
      toast({ kind: 'error', title: 'Delete failed', description: (err as Error).message });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Runbooks Library</h1>
          <p className="text-xs text-inkMuted mt-0.5">
            Automatically retrieved by GPT-5.6 Terra during Stage 2 correlation.
          </p>
        </div>
        <button onClick={openCreate} disabled={!canWrite} className="btn-primary text-xs">
          <Plus className="w-4 h-4" /> New Runbook
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* List */}
        <div className="lg:col-span-5 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-inkFaint absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Filter runbooks by keyword or tag..."
              className="input-field pl-9"
            />
          </div>
          <div className="space-y-2">
            {error ? (
              <div className="card p-6 text-center space-y-2">
                <p className="text-xs text-inkMuted">{error}</p>
                <button onClick={() => void load()} className="btn-primary text-xs">Retry</button>
              </div>
            ) : loading ? (
              <div className="h-40 card animate-pulse" />
            ) : runbooks.length === 0 ? (
              <div className="card p-6 text-center text-xs text-inkMuted">No runbooks found.</div>
            ) : (
            runbooks.map((rb) => (
              <button
                key={rb.id}
                onClick={() => setSelected(rb)}
                className={`w-full text-left p-4 rounded-xl border transition-colors ${
                  selected?.id === rb.id
                    ? 'bg-gold-300/[0.06] border-gold-300/40'
                    : 'bg-panel border-line hover:border-lineStrong'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-subtle text-accent">
                    {rb.category}
                  </span>
                  <span className="font-mono text-[10px] text-inkFaint">Used {rb.times_used}×</span>
                </div>
                <h3 className="text-sm font-semibold text-ink">{rb.title}</h3>
                <p className="text-xs text-inkMuted line-clamp-2 mt-1">{rb.summary}</p>
              </button>
            ))
            )}
          </div>
        </div>

        {/* Reader */}
        <div className="lg:col-span-7 card p-5">
          {selected ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                <div>
                  <div className="flex items-center gap-2 flex-wrap mb-1.5">
                    <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-gold-300/12 text-accent border border-gold-300/25">
                      {selected.category}
                    </span>
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-subtle text-inkMuted">
                      Scope: {selected.severity_scope}
                    </span>
                    {selected.service_name && (
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-subtle text-inkMuted">
                        {selected.service_name}
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg font-semibold text-ink">{selected.title}</h2>
                  <p className="text-xs text-inkMuted mt-1 leading-relaxed">{selected.summary}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button onClick={() => openEdit(selected)} disabled={!canWrite} className="btn-secondary text-xs py-1.5 px-2.5">
                    <Edit3 className="w-3.5 h-3.5" /> Edit
                  </button>
                  {isAdmin &&
                    (confirmDeleteId === selected.id ? (
                      <div className="flex items-center gap-1">
                        <button onClick={() => void remove(selected.id)} className="btn-danger text-xs py-1.5 px-2.5">
                          Confirm Delete
                        </button>
                        <button onClick={() => setConfirmDeleteId(null)} className="btn-secondary text-xs py-1.5 px-2">
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button onClick={() => setConfirmDeleteId(selected.id)} title="Delete runbook" className="btn-danger text-xs py-1.5 px-2.5">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ))}
                </div>
              </div>

              <div>
                <h3 className="label-xs mb-2.5">Standard Operating Steps</h3>
                <ol className="space-y-2">
                  {selected.steps.map((s, i) => (
                    <li key={i} className="flex items-start gap-3 p-2.5 rounded-lg bg-surface border border-line text-sm text-ink">
                      <span className="w-5 h-5 rounded-full bg-gold-300/15 text-accent font-mono text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                        {i + 1}
                      </span>
                      <span className="text-xs leading-relaxed text-inkMuted">{s}</span>
                    </li>
                  ))}
                </ol>
              </div>

              {selected.commands.length > 0 && (
                <div>
                  <h3 className="label-xs mb-2.5 flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-accent" /> Verified Commands
                  </h3>
                  <div className="space-y-2">
                    {selected.commands.map((cmd, idx) => (
                      <div key={idx} className="flex items-start justify-between gap-2 p-3 rounded-lg bg-surface border border-line font-mono text-xs text-ink dark:text-gold-100">
                        <code className="break-all">$ {cmd}</code>
                        <button
                          onClick={async () => {
                            const ok = await copyToClipboard(cmd);
                            if (ok) {
                              setCopiedIdx(idx);
                              setTimeout(() => setCopiedIdx(null), 1500);
                            } else {
                              toast({ kind: 'error', title: 'Clipboard blocked', description: 'Copy the command manually.' });
                            }
                          }}
                          className="text-inkFaint hover:text-ink shrink-0"
                        >
                          {copiedIdx === idx ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-1.5 pt-2 border-t border-line">
                {selected.tags.map((t) => (
                  <span key={t} className="font-mono text-[10px] px-2 py-0.5 rounded bg-subtle text-inkFaint">
                    #{t}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="py-16 text-center text-xs text-inkMuted">
              <BookOpen className="w-8 h-8 mx-auto mb-2 text-inkFaint" />
              Select a runbook to view steps and commands.
            </div>
          )}
        </div>
      </div>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editingId ? 'Edit Runbook' : 'Create Runbook'}>
        <form onSubmit={(e) => void save(e)} className="space-y-3.5">
          <div>
            <label className="label-xs block mb-1">Title</label>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="input-field" />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label-xs block mb-1">Category</label>
              <input required value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="input-field" />
            </div>
            <div>
              <label className="label-xs block mb-1">Severity Scope</label>
              <input required value={form.severityScope} onChange={(e) => setForm({ ...form, severityScope: e.target.value })} className="input-field" />
            </div>
            <div>
              <label className="label-xs block mb-1">Service</label>
              <select value={form.serviceId} onChange={(e) => setForm({ ...form, serviceId: e.target.value })} className="input-field">
                <option value="">Any service</option>
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="label-xs block mb-1">Summary</label>
            <textarea required rows={2} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} className="input-field resize-none" />
          </div>
          <div>
            <label className="label-xs block mb-1">Steps (one per line)</label>
            <textarea required rows={4} value={form.steps} onChange={(e) => setForm({ ...form, steps: e.target.value })} className="input-field resize-none" />
          </div>
          <div>
            <label className="label-xs block mb-1">Shell Commands (one per line, optional)</label>
            <textarea rows={3} value={form.commands} onChange={(e) => setForm({ ...form, commands: e.target.value })} className="input-field font-mono text-xs resize-none" />
          </div>
          <div>
            <label className="label-xs block mb-1">Tags (comma separated)</label>
            <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="postgres, timeout, rollback" className="input-field" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              {editingId ? 'Save Changes' : 'Create Runbook'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
