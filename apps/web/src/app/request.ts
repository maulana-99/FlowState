type ApiError = { error?: { message?: string; code?: string } };

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function request<T>(path: string, token?: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  const response = await fetch(path, { ...init, headers, cache: "no-store" });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as ApiError;
    throw new ApiRequestError(response.status, payload?.error?.message ?? `Request failed (${response.status})`, payload?.error?.code);
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}
