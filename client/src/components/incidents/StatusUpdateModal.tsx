import { useState } from 'react';
import { Sparkles, Loader2, Send } from 'lucide-react';
import { Modal } from '../common/Modal';
import { api } from '../../lib/api';
import { useToast } from '../../context/ToastContext';

export function StatusUpdateModal({
  open,
  onClose,
  incidentId,
  incidentKey,
  serviceName,
  onPublished,
}: {
  open: boolean;
  onClose: () => void;
  incidentId: string;
  incidentKey: string;
  serviceName?: string | null;
  onPublished: () => void;
}) {
  const { toast } = useToast();
  const [phase, setPhase] = useState<'investigating' | 'identified' | 'monitoring' | 'resolved'>('investigating');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const handleDraft = async () => {
    setDrafting(true);
    try {
      const res = await api.post<{ draft: { title: string; body: string; statusPhase: typeof phase }; aiMeta: { mode: string } }>(
        `/api/v1/incidents/${incidentId}/status-draft`
      );
      setTitle(res.draft.title);
      setBody(res.draft.body);
      setPhase(res.draft.statusPhase);
      toast({ kind: 'info', title: 'Drafted with GPT-5.6 Terra', description: `Safe customer-facing copy (${res.aiMeta.mode} mode).` });
    } catch (err) {
      toast({ kind: 'error', title: 'Failed to draft update', description: (err as Error).message });
    } finally {
      setDrafting(false);
    }
  };

  const handlePublish = async () => {
    if (!title.trim() || !body.trim()) return;
    setPublishing(true);
    try {
      await api.post(`/api/v1/incidents/${incidentId}/status-updates`, {
        title: title.trim(),
        body: body.trim(),
        statusPhase: phase,
        affectedServices: serviceName ? [serviceName] : ['Platform'],
      });
      toast({ kind: 'success', title: 'Status update published', description: 'Now visible on the public Status Page.' });
      setTitle('');
      setBody('');
      onPublished();
      onClose();
    } catch (err) {
      toast({ kind: 'error', title: 'Publish failed', description: (err as Error).message });
    } finally {
      setPublishing(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Publish Status Update · ${incidentKey}`}
      subtitle="Post a transparent, sanitized update to the external System Status Page."
      maxWidth="max-w-lg"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <label className="label-xs">Status Phase</label>
          <button onClick={() => void handleDraft()} disabled={drafting} className="btn-secondary text-xs py-1 px-2.5">
            {drafting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-emerald-400" />}
            Auto-draft with GPT-5.6 Terra
          </button>
        </div>
        <select value={phase} onChange={(e) => setPhase(e.target.value as typeof phase)} className="input-field">
          <option value="investigating">Investigating</option>
          <option value="identified">Identified</option>
          <option value="monitoring">Monitoring</option>
          <option value="resolved">Resolved</option>
        </select>

        <div>
          <label className="label-xs block mb-1.5">Headline</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Elevated errors on Checkout & Order Placement"
            className="input-field"
          />
        </div>

        <div>
          <label className="label-xs block mb-1.5">Customer-Facing Message</label>
          <textarea
            rows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Share clear impact and next update window (no internal hostnames or stack traces)..."
            className="input-field resize-none"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className="btn-secondary">
            Cancel
          </button>
          <button onClick={() => void handlePublish()} disabled={publishing || !title.trim() || !body.trim()} className="btn-primary">
            {publishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            Publish to Status Page
          </button>
        </div>
      </div>
    </Modal>
  );
}
