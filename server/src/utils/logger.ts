const SECRET_PATTERNS = [/sk-[a-zA-Z0-9_-]{16,}/g, /whsec_[a-zA-Z0-9_-]{12,}/g, /Bearer\s+[a-zA-Z0-9._-]{16,}/gi];

function redact(value: unknown): unknown {
  if (typeof value === 'string') {
    let out = value;
    for (const pat of SECRET_PATTERNS) {
      out = out.replace(pat, '[REDACTED]');
    }
    return out;
  }
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/key|secret|password|token|authorization/i.test(k)) {
        clean[k] = '[REDACTED]';
      } else {
        clean[k] = redact(v);
      }
    }
    return clean;
  }
  return value;
}

function writeLog(level: 'info' | 'warn' | 'error', msg: string, meta?: Record<string, unknown>) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: redact(msg),
    ...(meta ? (redact(meta) as Record<string, unknown>) : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  info: (msg: string, meta?: Record<string, unknown>) => writeLog('info', msg, meta),
  warn: (msg: string, meta?: Record<string, unknown>) => writeLog('warn', msg, meta),
  error: (msg: string, meta?: Record<string, unknown>) => writeLog('error', msg, meta),
};
