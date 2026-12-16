export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const TOKEN_STORAGE_KEY = 'sentinelops_session_token';
let memoryToken: string | null = null;

export function getSessionToken(): string | null {
  if (memoryToken) return memoryToken;
  try {
    const stored = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (stored) {
      memoryToken = stored;
      return stored;
    }
  } catch {
    // Storage may be blocked inside strict sandboxed iframes
  }
  try {
    const ls = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    if (ls) {
      memoryToken = ls;
      return ls;
    }
  } catch {
    // Ignore storage access errors
  }
  return null;
}

export function setSessionToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    else window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted iframes
  }
  try {
    if (token) window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted iframes
  }
}

function isEmbeddedOrProxied(): boolean {
  try {
    if (window.self !== window.top) return true;
  } catch {
    return true;
  }
  return /\.e2b\.|\.arena\.|preview/i.test(window.location.hostname);
}

function withQueryToken(path: string, token: string): string {
  if (path.includes('_st=') || path.includes('token=')) return path;
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}_st=${encodeURIComponent(token)}`;
}

async function execFetch(url: string, init: RequestInit | undefined, token: string | null): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  };
  if (token) {
    headers['X-Sentinel-Session'] = token;
    if (!headers['Authorization']) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }
  return fetch(url, {
    credentials: 'include',
    cache: 'no-store',
    ...init,
    headers,
  });
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getSessionToken();
  const isAuthLogin =
    path.includes('/api/v1/auth/login') ||
    path.includes('/api/v1/auth/demo-login') ||
    path.includes('/api/v1/auth/register');

  // Inside cross-site preview iframes / reverse proxies (where third-party cookies and Authorization
  // headers can be stripped by the proxy), attach the opaque session token via both X-Sentinel-Session
  // and _st query parameter (identical to SSE, never logged by the server).
  const initialUrl = token && !isAuthLogin && isEmbeddedOrProxied() ? withQueryToken(path, token) : path;
  let res = await execFetch(initialUrl, init, token);

  // Automatic single retry with _st if an unknown proxy stripped both Cookie & custom headers
  if (res.status === 401 && token && !isAuthLogin && initialUrl === path) {
    res = await execFetch(withQueryToken(path, token), init, token);
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  if (!res.ok) {
    if (res.status === 401 && !path.includes('/api/v1/auth/')) {
      setSessionToken(null);
      window.dispatchEvent(new Event('sentinelops:unauthorized'));
    }
    const errObj = (data as { error?: { code?: string; message?: string; details?: unknown } })?.error;
    throw new ApiError(
      res.status,
      errObj?.code || 'HTTP_ERROR',
      errObj?.message || `Request failed (${res.status})`,
      errObj?.details
    );
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path, { method: 'GET' }),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body !== undefined ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: body !== undefined ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};
