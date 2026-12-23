export type Direction = 'IN' | 'OUT' | 'INTERNAL';
export type Status = 'PENDING' | 'COMPLETED' | 'FAILED';
export type User = { id: string; email: string; name: string; role: 'USER' | 'ADMIN' };
type Session = { accessToken: string; user: User };
export type Account = { id: string; name: string; currency: 'USD'; balanceMinor: string; createdAt: string };
export type Category = { id: string; name: string };
export type Transaction = {
  id: string;
  type: 'TRANSFER' | 'TOPUP';
  status: Status;
  amountMinor: string;
  description: string | null;
  categoryId: string | null;
  sourceAccountId: string | null;
  targetAccountId: string | null;
  createdAt: string;
  direction?: Direction;
};
export type Analytics = {
  incomeMinor: string;
  expenseMinor: string;
  monthly: Array<{ month: string; incomeMinor: string; expenseMinor: string }>;
  categories: Array<Category & { amountMinor: string }>;
};
export type Page<T> = { items: T[]; total: number; page: number; limit: number };
export type AdminUser = User & { createdAt: string };
export type AuditEvent = {
  id: string;
  actorId: string | null;
  action: string;
  entityId: string | null;
  createdAt: string;
  metadata: Record<string, unknown> | null;
};
export type TransactionFilter = {
  page?: number; limit?: number; query?: string; status?: Status | ''; categoryId?: string;
  accountId?: string; direction?: Direction | '';
};
type TransferInput = {
  sourceAccountId: string; targetAccountId: string; amountMinor: string;
  categoryId?: string; description?: string;
};

let accessToken: string | null = null;
let refreshRequest: Promise<Session> | null = null;
let sessionVersion = 0;

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}
export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'An unexpected error occurred.';
}

function params(values: Record<string, string | number | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  return query.size ? '?' + query : '';
}

function json(method: string, body?: unknown, headers?: HeadersInit): RequestInit {
  return { method, headers, body: body === undefined ? undefined : JSON.stringify(body) };
}

async function fetchJson<T>(path: string, init: RequestInit, token: string | null) {
  const headers = new Headers(init.headers);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', 'Bearer ' + token);

  let response: Response;
  try {
    response = await fetch('/api' + path, { ...init, headers, credentials: 'same-origin' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'The server is unreachable. Check that FinCore is running and try again.');
  }

  const body: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
  if (!response.ok) {
    const message = body && typeof body === 'object' && 'message' in body ? body.message : undefined;
    const fullMessage = Array.isArray(message)
      ? message.filter((item): item is string => typeof item === 'string').join(' ')
      : typeof message === 'string' ? message : response.status >= 500 ? 'FinCore is temporarily unavailable.' : 'Request failed (' + response.status + ').';
    throw new ApiError(response.status, fullMessage);
  }
  if (body === undefined && response.status !== 204) throw new ApiError(502, 'The server returned an invalid response.');
  return body as T;
}

function remember(session: Session) {
  accessToken = session.accessToken;
  return session.user;
}

function refresh() {
  const version = sessionVersion;
  refreshRequest ??= fetchJson<Session>('/auth/refresh', json('POST', {}), null)
    .then((session) => {
      if (version !== sessionVersion) throw new ApiError(401, 'Session changed.');
      remember(session);
      return session;
    })
    .finally(() => { refreshRequest = null; });
  return refreshRequest;
}

async function authorized<T>(path: string, init: RequestInit = {}) {
  const initialToken = accessToken;
  const version = sessionVersion;
  try {
    return await fetchJson<T>(path, init, initialToken);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || init.signal?.aborted || version !== sessionVersion) throw error;
    try {
      if (!accessToken || accessToken === initialToken) await refresh();
    } catch (refreshError) {
      if (!(refreshError instanceof ApiError) || refreshError.status !== 401 || version !== sessionVersion) throw refreshError;
      accessToken = null;
      window.dispatchEvent(new Event('fincore:expired'));
      throw new ApiError(401, 'Your session has expired. Sign in again.');
    }
    return fetchJson<T>(path, init, accessToken);
  }
}

async function authenticate(path: string, body: { email: string; password: string; name?: string }) {
  const session = await fetchJson<Session>(path, json('POST', body), null);
  sessionVersion++;
  return remember(session);
}

export const api = {
  login: (email: string, password: string) => authenticate('/auth/login', { email, password }),
  register: (email: string, password: string, name: string) => authenticate('/auth/register', { email, password, name }),
  restore: () => refresh().then((session) => session.user),
  logout: async () => {
    await authorized<void>('/auth/logout', json('POST', {}));
    sessionVersion++;
    accessToken = null;
  },
  updateProfile: (name: string) => authorized<User>('/profile', json('PATCH', { name })),
  accounts: (signal?: AbortSignal) => authorized<Account[]>('/accounts', { signal }),
  createAccount: (name: string) => authorized<Account>('/accounts', json('POST', { name })),
  categories: (signal?: AbortSignal) => authorized<Category[]>('/categories', { signal }),
  transactions: (filter: TransactionFilter, signal?: AbortSignal) =>
    authorized<Page<Transaction>>('/transactions' + params(filter), { signal }),
  transfer: (input: TransferInput, key: string) =>
    authorized<Transaction>('/transfers', json('POST', input, { 'Idempotency-Key': key })),
  analytics: (months: number, signal?: AbortSignal) =>
    authorized<Analytics>('/analytics' + params({ months }), { signal }),
  topUp: (accountId: string, amountMinor: string, key: string) => authorized<Transaction>('/payments', json('POST', { accountId, amountMinor }, { 'Idempotency-Key': key })),
  simulate: (id: string, status: 'COMPLETED' | 'FAILED') =>
    authorized<Transaction>('/payments/' + encodeURIComponent(id) + '/simulate', json('POST', { status })),
  adminUsers: (page: number, query: string, signal?: AbortSignal) =>
    authorized<Page<AdminUser>>('/admin/users' + params({ page, query, limit: 10 }), { signal }),
  adminTransactions: (page: number, query: string, signal?: AbortSignal) =>
    authorized<Page<Transaction>>('/admin/transactions' + params({ page, query, limit: 10 }), { signal }),
  adminAudit: (page: number, query: string, signal?: AbortSignal) =>
    authorized<Page<AuditEvent>>('/admin/audit' + params({ page, query, limit: 10 }), { signal }),
};
