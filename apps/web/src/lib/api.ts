export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** 极简 fetch 封装：/api 前缀走 vite 代理到 8100 */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const deadline = !init && !path.startsWith("/backup/export") ? AbortSignal.timeout(path.startsWith("/discovery/") ? 15000 : 8000) : undefined;
  const res = await fetch(`/api${path}`, {
    ...init,
    signal: init?.signal ?? deadline,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  }).catch((error: unknown) => {
    if (deadline?.aborted) throw new ApiError(408, "读取超时，请重试");
    throw error;
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(res.status, payload?.message ?? `请求失败（${res.status}）`);
  }
  const result=await res.json() as T;
  if(init?.method && /^\/(tasks|recycle|reading\/articles|workbench\/focus|goals|links|projects)(\/|$)/.test(path)) window.dispatchEvent(new Event("lifeos:progress"));
  if(init?.method==="DELETE"&&result&&typeof result==="object"&&"undoToken" in result)
    window.dispatchEvent(new CustomEvent("lifeos:recycle",{detail:result.undoToken}));
  return result;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body === undefined ? "{}" : JSON.stringify(body) }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body: body === undefined ? "{}" : JSON.stringify(body) }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PUT", body: body === undefined ? "{}" : JSON.stringify(body) }),
  del: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};
