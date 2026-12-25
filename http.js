import { ProviderError, ErrorType, classifyHttp } from "./errors.js";

export function parseRetryAfter(value) {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

// طلب JSON موحّد: يفرّق بين انقطاع الشبكة، والمهلة، وأخطاء HTTP.
export async function postJson(url, { headers, body, signal, fetchImpl = fetch, classify }) {
  let res, text;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal
    });
    text = await res.text();
  } catch (err) {
    if (signal?.aborted) throw new ProviderError(ErrorType.TIMEOUT, "request aborted after timeout");
    throw new ProviderError(ErrorType.NETWORK, String(err?.cause?.code || err?.message || "fetch failed"));
  }

  let data = null;
  try { data = JSON.parse(text); } catch { /* رد ليس JSON */ }

  if (!res.ok) {
    const retryAfterMs = parseRetryAfter(res.headers.get("retry-after"));
    throw (classify?.(res.status, data, text, retryAfterMs)) || classifyHttp(res.status, text, retryAfterMs);
  }
  if (!data) throw new ProviderError(ErrorType.TRANSIENT, "invalid JSON from provider", { status: res.status });
  return data;
}

export function requireText(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new ProviderError(ErrorType.TRANSIENT, "empty model response");
  return text;
}
