// موجّه المزوّدين: محاولة بالترتيب، إعادة ذكية للأخطاء المؤقتة، ثم التحويل.
// لا توجد حلقة: كل مزوّد يُزار مرة واحدة على الأكثر، وعدد المحاولات محدود.
import { ProviderError, ErrorType, ERROR_LABELS_AR } from "./errors.js";
import { PROVIDERS } from "./providers/index.js";

const RETRYABLE = new Set([ErrorType.NETWORK, ErrorType.TRANSIENT, ErrorType.RATE_LIMIT]);
const MAX_RETRY_WAIT_MS = 3000; // إن طلب المزوّد انتظاراً أطول ننتقل للتالي

// ذاكرة مؤقتة لتخطي مزوّد نفدت حصته (خاصة بكل نسخة تشغيل، وليست دائمة).
const cooldowns = new Map();
export const resetCooldowns = () => cooldowns.clear();

function fingerprint(value = "") {
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = (hash * 31 + value.charCodeAt(i)) | 0;
  return hash;
}
const cooldownKey = (provider, env) => `${provider.id}:${provider.model(env)}:${fingerprint(provider.credential?.(env))}`;

function cooldownUntil(provider, err, now) {
  if (err.type === ErrorType.QUOTA) {
    if (err.retryAfterMs) return now + err.retryAfterMs;
    // حصة Cloudflare المجانية تتجدد 00:00 UTC
    if (provider.id === "cloudflare") return new Date(now).setUTCHours(24, 0, 0, 0);
    return now + 10 * 60_000;
  }
  if (err.type === ErrorType.RATE_LIMIT) return now + Math.min(err.retryAfterMs ?? 30_000, 10 * 60_000);
  if (err.type === ErrorType.AUTH || err.type === ErrorType.MODEL) return now + 5 * 60_000;
  return 0;
}

export function providerStatus(env, providers = PROVIDERS, now = Date.now()) {
  return providers.map((p) => {
    const configured = p.isConfigured(env);
    const cd = configured ? cooldowns.get(cooldownKey(p, env)) : null;
    return {
      id: p.id,
      name: p.label,
      model: p.model(env),
      configured,
      status: !configured ? "not_configured" : cd && cd.until > now ? cd.type : "ready"
    };
  });
}

function redact(text, env) {
  let out = String(text || "");
  for (const [name, value] of Object.entries(env)) {
    if (/KEY|TOKEN|SECRET|ACCOUNT_ID/.test(name) && typeof value === "string" && value.length >= 4) {
      out = out.split(value).join("[REDACTED]");
    }
  }
  return out
    .replace(/(Bearer\s+)[\w.\-]+/gi, "$1[REDACTED]")
    .replace(/\b(gsk_|AIza)[\w\-]{6,}/g, "[REDACTED]")
    .slice(0, 200);
}

async function withTimeout(ms, task) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ProviderError(ErrorType.TIMEOUT, `no response within ${ms}ms`));
    }, ms);
  });
  try {
    return await Promise.race([task(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const numberSetting = (value, fallback, min, max) => {
  const n = Number(value);
  return value !== undefined && value !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export async function routeChat({ env, system, messages }, {
  providers = PROVIDERS,
  fetchImpl,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
  log = (entry) => console.log(JSON.stringify(entry)),
  requestId = crypto.randomUUID().slice(0, 8)
} = {}) {
  const timeoutMs = numberSetting(env.PROVIDER_TIMEOUT_MS, 20_000, 100, 60_000);
  const totalMs = numberSetting(env.TOTAL_TIMEOUT_MS, 50_000, 100, 120_000);
  const maxRetries = numberSetting(env.MAX_RETRIES, 1, 0, 3);
  const deadline = now() + totalMs;
  const trace = [];

  const record = (provider, outcome, extra = {}) => {
    const { detail, ...safe } = extra;
    trace.push({ provider: provider.id, name: provider.label, outcome, ...safe });
    log({
      time: new Date(now()).toISOString(), requestId, provider: provider.id,
      model: provider.model(env), outcome, ...safe,
      ...(detail ? { detail: redact(detail, env) } : {})
    });
  };

  for (const provider of providers) {
    if (!provider.isConfigured(env)) { record(provider, "not_configured"); continue; }

    const key = cooldownKey(provider, env);
    const cooling = cooldowns.get(key);
    if (cooling && cooling.until > now()) { record(provider, "cooldown", { reason: cooling.type }); continue; }

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      const remaining = deadline - now();
      if (remaining <= 0) return failure(trace, requestId, ErrorType.TIMEOUT);
      const started = now();
      try {
        const reply = await withTimeout(Math.min(timeoutMs, remaining), (signal) =>
          provider.call({ env, system, messages, maxTokens: 1600, temperature: 0.65, signal, fetchImpl }));
        cooldowns.delete(key);
        record(provider, "success", { attempt, durationMs: now() - started });
        return {
          ok: true, reply, requestId, trace,
          provider: provider.id, providerName: provider.label, model: provider.model(env)
        };
      } catch (raw) {
        const err = raw instanceof ProviderError ? raw : new ProviderError(ErrorType.TRANSIENT, String(raw?.message || raw));
        record(provider, err.type, { attempt, status: err.status, durationMs: now() - started, detail: err.message });

        const wait = err.retryAfterMs ?? 400 * 2 ** (attempt - 1) + Math.floor(Math.random() * 100);
        const retry = RETRYABLE.has(err.type) && attempt <= maxRetries && wait <= MAX_RETRY_WAIT_MS && now() + wait < deadline;
        if (retry) { await sleep(wait); continue; }

        const until = cooldownUntil(provider, err, now());
        if (until) cooldowns.set(key, { until, type: err.type });
        break;
      }
    }
  }
  return failure(trace, requestId);
}

function failure(trace, requestId, forced) {
  // آخر حالة لكل مزوّد
  const last = new Map();
  for (const t of trace) last.set(t.provider, t);
  const tried = [...last.values()].filter((t) => t.outcome !== "not_configured");
  const types = new Set(tried.map((t) => (t.outcome === "cooldown" ? t.reason : t.outcome)));
  if (forced) types.add(forced);
  const only = (...allowed) => types.size > 0 && [...types].every((t) => allowed.includes(t));

  let code = "all_failed", status = 502;
  let message = "تعذّر على جميع مزوّدي الذكاء الاصطناعي الرد حالياً.";
  if (!tried.length && !forced) {
    code = "not_configured"; status = 503;
    message = "لم يُضبط أي مزوّد ذكاء اصطناعي بعد. أضف ربط Workers AI أو مفتاح Groq أو Gemini (راجع README_AR.md).";
  } else if (only("quota", "rate_limit")) {
    code = "quota"; status = 429;
    message = "بلغ جميع المزوّدين حدود الحصة المجانية. انتظر قليلاً أو حتى تتجدد الحصة اليومية.";
  } else if (only("auth")) {
    code = "auth"; status = 502;
    message = "رفض المزوّدون مفاتيح API. تحقق من صحة المفاتيح في الإعدادات.";
  } else if (only("network")) {
    code = "network"; status = 502;
    message = "تعذّر الاتصال بمزوّدي الذكاء. قد يكون الإنترنت أو الشبكة منقطعة؛ حاول مجدداً.";
  } else if (only("timeout")) {
    code = "timeout"; status = 504;
    message = "استجابة المزوّدين بطيئة جداً وانتهت المهلة. حاول مرة أخرى.";
  }

  const summary = [...last.values()]
    .map((t) => {
      const why = t.outcome === "cooldown" ? `${ERROR_LABELS_AR[t.reason]} (متخطّى مؤقتاً)` : ERROR_LABELS_AR[t.outcome];
      return `• ${t.name}: ${why}`;
    })
    .join("\n");

  return { ok: false, code, status, message: summary ? `${message}\n${summary}` : message, requestId, trace };
}
