import { useState } from 'react';
import { Check, Copy, FileCode2 } from 'lucide-react';
import { copyToClipboard } from '../../lib/format';

export function DiffViewer({ diff, filePath, label }: { diff: string; filePath?: string | null; label?: string }) {
  const [copied, setCopied] = useState(false);
  const lines = diff.replace(/\r\n/g, '\n').split('\n');

  const handleCopy = async () => {
    const ok = await copyToClipboard(diff);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="rounded-xl border border-line overflow-hidden bg-surface">
      <div className="px-3.5 py-2 border-b border-line bg-subtle/60 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FileCode2 className="w-3.5 h-3.5 text-accent shrink-0" />
          <span className="font-mono text-xs text-ink truncate">{filePath || 'patch.diff'}</span>
          {label && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-gold-300/12 text-accent border border-gold-300/25 font-medium shrink-0">
              {label}
            </span>
          )}
        </div>
        <button
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 text-[11px] text-inkMuted hover:text-ink px-2 py-1 rounded hover:bg-panelHover transition-colors"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          {copied ? 'Copied' : 'Copy patch'}
        </button>
      </div>
      <div className="overflow-x-auto font-mono text-[12px] leading-[1.6] py-1.5">
        {lines.map((line, idx) => {
          let cls = 'text-inkMuted';
          let gutter = 'text-inkFaint/50';
          if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git') || line.startsWith('index ')) {
            cls = 'text-inkFaint bg-subtle/40 font-medium';
          } else if (line.startsWith('@@')) {
            cls = 'text-accent bg-gold-300/8';
          } else if (line.startsWith('+')) {
            cls = 'text-emerald-300 dark:text-emerald-300 bg-emerald-500/14 !text-emerald-700 dark:!text-emerald-300';
            gutter = 'text-emerald-500/70';
          } else if (line.startsWith('-')) {
            cls = 'bg-rose-500/14 !text-rose-700 dark:!text-rose-300';
            gutter = 'text-rose-500/70';
          }
          return (
            <div key={idx} className={`flex px-3 whitespace-pre ${cls}`}>
              <span className={`w-8 shrink-0 select-none text-right pr-3 text-[10px] tabular-nums ${gutter}`}>
                {idx + 1}
              </span>
              <span className="flex-1">{line || ' '}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
