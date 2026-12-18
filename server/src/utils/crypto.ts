import crypto from 'node:crypto';

export function newId(): string {
  return crypto.randomUUID();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(keyHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function computeHmacSha256(secret: string, rawBody: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

export function verifyHmacSignature(secret: string, rawBody: string, headerValue: string): boolean {
  if (!headerValue) return false;
  const normalized = headerValue.startsWith('sha256=') ? headerValue.slice(7) : headerValue;
  const expected = computeHmacSha256(secret, rawBody);
  const a = Buffer.from(normalized, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function computeFingerprint(parts: string[]): string {
  return sha256Hex(parts.map((p) => p.trim().toLowerCase()).join('|')).slice(0, 24);
}

export type DedupStrategy =
  | 'initial_trigger'
  | 'explicit_fingerprint'
  | 'normalized_signature'
  | 'split_override'
  | 'manual_split';

export interface MatchToken {
  field: string;
  raw: string;
  normalized: string;
}

export interface DerivedDedupKey {
  fingerprint: string;
  strategy: 'explicit_fingerprint' | 'normalized_signature';
  titleNorm: string;
  tokens: MatchToken[];
  mergeReason: string;
}

/**
 * Strip only volatile instance/telemetry tokens (UUIDs, timestamps, IPs, replica numbers,
 * hex container IDs, unit-suffixed metrics, 5+ digit IDs) while preserving semantic codes
 * such as HTTP 502 vs 504, 429 vs 503, HTTP/3, and error-class numbers.
 */
export function normalizeAlertTitle(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b\d{4}-\d{2}-\d{2}(?:[t ]\d{2}:\d{2}:\d{2}(?:\.\d+)?z?)?\b/gi, '<ts>')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\b/g, '<ip>')
    .replace(
      /\b(pod|worker|node|shard|replica|enactor|instance|host|broker|container|task|job|pid|slot|az)[-_#]\d+\b/gi,
      '$1-<n>'
    )
    .replace(/(^|[\s_\-/:=])(?=[0-9a-f]{6,}\b)(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{6,}\b/gi, '$1<id>')
    .replace(/<id>-(?=[a-z0-9]*\d)[a-z0-9]{4,6}\b/gi, '<id>-<id>')
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|us|ns|secs?|min|mins|%|kb|mb|gb|tb|bytes|rps|qps|rows|req\/s)\b/gi, '<val>')
    .replace(/\b\d{5,}\b/g, '<num>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function deriveDedupKey(input: {
  serviceSlug?: string | null;
  source: string;
  title: string;
  explicitFingerprint?: string | null;
}): DerivedDedupKey {
  const titleNorm = normalizeAlertTitle(input.title);
  const explicit = input.explicitFingerprint?.trim();
  if (explicit) {
    return {
      fingerprint: explicit,
      strategy: 'explicit_fingerprint',
      titleNorm,
      tokens: [
        { field: 'fingerprint', raw: explicit, normalized: explicit },
        { field: 'source', raw: input.source, normalized: input.source.trim().toLowerCase() },
        ...(input.serviceSlug
          ? [{ field: 'service', raw: input.serviceSlug, normalized: input.serviceSlug.trim().toLowerCase() }]
          : []),
      ],
      mergeReason: `Matched explicit webhook fingerprint "${explicit.length > 32 ? explicit.slice(0, 32) + '…' : explicit}" provided by ${input.source}.`,
    };
  }

  const svcRaw = input.serviceSlug?.trim() || 'unknown';
  const svcNorm = svcRaw.toLowerCase();
  const srcNorm = input.source.trim().toLowerCase();
  const fingerprint = computeFingerprint([svcNorm, srcNorm, titleNorm]);
  return {
    fingerprint,
    strategy: 'normalized_signature',
    titleNorm,
    tokens: [
      { field: 'service', raw: svcRaw, normalized: svcNorm },
      { field: 'source', raw: input.source, normalized: srcNorm },
      { field: 'title', raw: input.title.trim(), normalized: titleNorm },
    ],
    mergeReason: `Matched normalized signature on service "${svcNorm}", source "${srcNorm}", and normalized title "${titleNorm}".`,
  };
}
