export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Throws ApiError when the server answers with an error, and TypeError when it can't be reached. */
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) throw new ApiError(res.status, data?.error ?? `The server answered ${res.status}`);
  return data as T;
}

export const errorText = (e: unknown): string =>
  e instanceof ApiError ? e.message
    : e instanceof TypeError ? "Can't reach the server"
      : e instanceof Error ? e.message : 'Something went wrong';
