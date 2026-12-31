// Today's request helper (web/src/lib/api.ts) for the calls Studio makes, over the new server's error shape
// ({error: {code, message}}). Course scope is named in the URL (`?course=` or `/api/courses/<key>/…`), not a header.
import { live } from './live.svelte';
import { site } from './base';

export class ApiError extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number) {
    super(message);
  }
}

/** Called when the host refuses a browser without its key (a tab opened some other way than the launcher). */
export const signIn = { refused: () => {} };

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    const file = body instanceof Blob;
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = file ? body.type : 'application/json';
    response = await fetch(site(path), { method, headers, body: body === undefined ? undefined : file ? body : JSON.stringify(body) });
  } catch {
    throw new ApiError('The learning host is not reachable. Check that it is still running in your terminal.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = data.error;
    const message = typeof error === 'string' ? error : error?.message;
    const code = typeof error === 'string' ? data.code : error?.code;
    if (response.status === 401 && code === 'not_signed_in') signIn.refused();
    throw new ApiError(message ?? `Request failed (${response.status})`, code, response.status);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
  /** Sends a file as the raw request body, typed by the file. */
  upload: <T>(path: string, file: Blob) => request<T>('POST', path, file),
};

export const newId = () => crypto.randomUUID();

/** A path under the open course: `/api/courses/<key><path>`. */
export const courseApi = (path: string) => `/api/courses/${encodeURIComponent(live.key ?? '')}${path}`;

/** Adds a scope to an endpoint that names it by query: a course (the open one unless named), or the library page's Studio. */
export function scoped(path: string, scope: 'course' | 'library' = 'course', key = live.key) {
  const query = scope === 'library' ? 'scope=library' : `course=${encodeURIComponent(key ?? '')}`;
  return `${path}${path.includes('?') ? '&' : '?'}${query}`;
}
