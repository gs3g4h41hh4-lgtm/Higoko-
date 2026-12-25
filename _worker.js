// ../../out/HIGOKO_v0.3/functions/_lib/errors.js
var ErrorType = Object.freeze({
  NETWORK: "network",
  // تعذّر الوصول إلى المزوّد
  TIMEOUT: "timeout",
  // استجابة بطيئة
  AUTH: "auth",
  // مفتاح غير صحيح أو بلا صلاحية
  QUOTA: "quota",
  // نفدت الحصة (يومية/شهرية)
  RATE_LIMIT: "rate_limit",
  // حد مؤقت للطلبات في الدقيقة
  TRANSIENT: "transient",
  // خطأ خادم مؤقت أو رد فارغ
  MODEL: "model_unavailable",
  // النموذج موقوف أو غير موجود
  REQUEST: "request_rejected"
  // المزوّد رفض الطلب (حجم/صيغة/فلترة)
});
var ProviderError = class extends Error {
  constructor(type, detail = "", { status, retryAfterMs } = {}) {
    super(detail || type);
    this.name = "ProviderError";
    this.type = type;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
};
var ERROR_LABELS_AR = {
  network: "تعذّر الاتصال",
  timeout: "انتهت مهلة الاستجابة",
  auth: "مفتاح API غير صحيح أو بلا صلاحية",
  quota: "نفدت الحصة المجانية",
  rate_limit: "تجاوز حد الطلبات مؤقتاً",
  transient: "خطأ مؤقت لدى المزوّد",
  model_unavailable: "النموذج غير متاح",
  request_rejected: "رفض المزوّد الطلب",
  not_configured: "غير مُعدّ",
  cooldown: "متخطّى مؤقتاً بعد فشل سابق"
};
function classifyHttp(status, text = "", retryAfterMs) {
  const opts = { status, retryAfterMs };
  const make = (type) => new ProviderError(type, text, opts);
  if (status === 401 || status === 403) return make(ErrorType.AUTH);
  if (status === 402) return make(ErrorType.QUOTA);
  if (status === 429) {
    const daily = /per[ _-]?day|\bdaily\b|\bTPD\b|\bRPD\b|PerDay|allocation/i.test(text);
    return make(daily ? ErrorType.QUOTA : ErrorType.RATE_LIMIT);
  }
  if (status === 404 || status === 410) return make(ErrorType.MODEL);
  if (status === 408 || status === 504) return make(ErrorType.TIMEOUT);
  if (status >= 500 || status === 498) return make(ErrorType.TRANSIENT);
  return make(ErrorType.REQUEST);
}

// ../../out/HIGOKO_v0.3/functions/_lib/http.js
function parseRetryAfter(value) {
  if (!value) return void 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1e3);
  const date = Date.parse(value);
  return Number.isNaN(date) ? void 0 : Math.max(0, date - Date.now());
}
async function postJson(url, { headers, body, signal, fetchImpl = fetch, classify }) {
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
  try {
    data = JSON.parse(text);
  } catch {
  }
  if (!res.ok) {
    const retryAfterMs = parseRetryAfter(res.headers.get("retry-after"));
    throw classify?.(res.status, data, text, retryAfterMs) || classifyHttp(res.status, text, retryAfterMs);
  }
  if (!data) throw new ProviderError(ErrorType.TRANSIENT, "invalid JSON from provider", { status: res.status });
  return data;
}
function requireText(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new ProviderError(ErrorType.TRANSIENT, "empty model response");
  return text;
}

// ../../out/HIGOKO_v0.3/functions/_lib/providers/cloudflare.js
var DEFAULT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
var CODE_TYPES = {
  3036: ErrorType.QUOTA,
  3040: ErrorType.TRANSIENT,
  3007: ErrorType.TIMEOUT,
  3008: ErrorType.TIMEOUT,
  3023: ErrorType.AUTH,
  3041: ErrorType.AUTH,
  5016: ErrorType.AUTH,
  5018: ErrorType.AUTH,
  5035: ErrorType.AUTH,
  1e4: ErrorType.AUTH,
  3042: ErrorType.MODEL,
  5007: ErrorType.MODEL,
  5028: ErrorType.MODEL,
  3003: ErrorType.REQUEST,
  3006: ErrorType.REQUEST,
  5004: ErrorType.REQUEST
};
function classifyCloudflare(code, message = "", status) {
  if (/daily free allocation|neurons/i.test(message)) return new ProviderError(ErrorType.QUOTA, message, { status });
  if (CODE_TYPES[code]) return new ProviderError(CODE_TYPES[code], message, { status });
  if (status) return classifyHttp(status, message);
  if (/network|connection|fetch failed/i.test(message)) return new ProviderError(ErrorType.NETWORK, message);
  if (/unauthorized|authentication|not logged in/i.test(message)) return new ProviderError(ErrorType.AUTH, message);
  return new ProviderError(ErrorType.TRANSIENT, message);
}
function extractText(result) {
  return result?.response || result?.choices?.[0]?.message?.content || result?.result?.response || "";
}
var cloudflare_default = {
  id: "cloudflare",
  label: "Cloudflare Workers AI",
  model: (env) => env.CLOUDFLARE_MODEL || DEFAULT_MODEL,
  // يعمل عبر الربط env.AI داخل Cloudflare، أو عبر REST خارجها.
  isConfigured: (env) => Boolean(env.AI || env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN),
  credential: (env) => env.AI ? "binding" : env.CLOUDFLARE_API_TOKEN,
  async call({ env, system, messages, maxTokens, temperature, signal, fetchImpl }) {
    const model = this.model(env);
    const input = {
      messages: [{ role: "system", content: system }, ...messages],
      max_tokens: maxTokens,
      temperature
    };
    if (/gemma-4/.test(model)) input.chat_template_kwargs = { enable_thinking: false };
    if (env.AI) {
      let result;
      try {
        result = await env.AI.run(model, input);
      } catch (err) {
        const message = String(err?.message || "AI_ERROR");
        const fromText = message.match(/^(?:[A-Za-z]*Error:\s*)?(\d{4,5})\b/)?.[1];
        throw classifyCloudflare(Number(err?.internalCode || err?.code || fromText), message, err?.status);
      }
      return requireText(extractText(result));
    }
    const base = env.CLOUDFLARE_BASE_URL || "https://api.cloudflare.com";
    const data = await postJson(`${base}/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID)}/ai/run/${model}`, {
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
      body: input,
      signal,
      fetchImpl,
      classify: (status, body, text) => {
        const first = body?.errors?.[0];
        return classifyCloudflare(Number(first?.code), first?.message || text, status);
      }
    });
    return requireText(extractText(data.result));
  }
};

// ../../out/HIGOKO_v0.3/functions/_lib/providers/openai-compatible.js
function openAiCompatible({ id, label, keyVar, modelVar, defaultModel, baseUrlVar, defaultBaseUrl, extraBody }) {
  return {
    id,
    label,
    model: (env) => env[modelVar] || defaultModel,
    isConfigured: (env) => Boolean(env[keyVar]),
    credential: (env) => env[keyVar],
    async call({ env, system, messages, maxTokens, temperature, signal, fetchImpl }) {
      const model = this.model(env);
      const data = await postJson(`${env[baseUrlVar] || defaultBaseUrl}/chat/completions`, {
        headers: { Authorization: `Bearer ${env[keyVar]}` },
        body: {
          model,
          messages: [{ role: "system", content: system }, ...messages],
          max_completion_tokens: maxTokens,
          temperature,
          ...extraBody?.(model)
        },
        signal,
        fetchImpl
      });
      return requireText(data.choices?.[0]?.message?.content);
    }
  };
}

// ../../out/HIGOKO_v0.3/functions/_lib/providers/groq.js
var groq_default = openAiCompatible({
  id: "groq",
  label: "Groq",
  keyVar: "GROQ_API_KEY",
  modelVar: "GROQ_MODEL",
  defaultModel: "openai/gpt-oss-20b",
  baseUrlVar: "GROQ_BASE_URL",
  defaultBaseUrl: "https://api.groq.com/openai/v1",
  // نماذج gpt-oss "تفكّر" قبل الرد؛ نقلّل ذلك حتى لا يستهلك كل الرموز.
  extraBody: (model) => model.includes("gpt-oss") ? { reasoning_effort: "low", include_reasoning: false } : {}
});

// ../../out/HIGOKO_v0.3/functions/_lib/providers/gemini.js
var DEFAULT_MODEL2 = "gemini-3.5-flash-lite";
function classifyGemini(status, body, text, retryAfterMs) {
  const error = body?.error;
  const details = JSON.stringify(error?.details || []);
  if (/API_KEY_INVALID|API key not valid|API key expired/i.test(details + (error?.message || text))) {
    return new ProviderError(ErrorType.AUTH, error?.message || "invalid API key", { status });
  }
  const delay = details.match(/"retryDelay":"([\d.]+)s"/)?.[1];
  return classifyHttp(status, `${error?.message || text} ${details}`, delay ? parseRetryAfter(delay) : retryAfterMs);
}
var gemini_default = {
  id: "gemini",
  label: "Google Gemini",
  model: (env) => env.GEMINI_MODEL || DEFAULT_MODEL2,
  isConfigured: (env) => Boolean(env.GEMINI_API_KEY),
  credential: (env) => env.GEMINI_API_KEY,
  async call({ env, system, messages, maxTokens, signal, fetchImpl }) {
    const base = env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta";
    const data = await postJson(`${base}/models/${encodeURIComponent(this.model(env))}:generateContent`, {
      headers: { "x-goog-api-key": env.GEMINI_API_KEY },
      // في الترويسة، لا في الرابط
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        generationConfig: { maxOutputTokens: maxTokens }
        // Gemini 3 يوصي بترك temperature الافتراضية
      },
      signal,
      fetchImpl,
      classify: classifyGemini
    });
    const candidate = data.candidates?.[0];
    const text = (candidate?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
    if (!text && (data.promptFeedback?.blockReason || /SAFETY|PROHIBITED|BLOCKLIST|RECITATION/.test(candidate?.finishReason || ""))) {
      throw new ProviderError(ErrorType.REQUEST, "blocked by provider filter");
    }
    return requireText(text);
  }
};

// ../../out/HIGOKO_v0.3/functions/_lib/providers/index.js
var PROVIDERS = [cloudflare_default, groq_default, gemini_default];

// ../../out/HIGOKO_v0.3/functions/_lib/router.js
var RETRYABLE = /* @__PURE__ */ new Set([ErrorType.NETWORK, ErrorType.TRANSIENT, ErrorType.RATE_LIMIT]);
var MAX_RETRY_WAIT_MS = 3e3;
var cooldowns = /* @__PURE__ */ new Map();
function fingerprint(value = "") {
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = hash * 31 + value.charCodeAt(i) | 0;
  return hash;
}
var cooldownKey = (provider, env) => `${provider.id}:${provider.model(env)}:${fingerprint(provider.credential?.(env))}`;
function cooldownUntil(provider, err, now) {
  if (err.type === ErrorType.QUOTA) {
    if (err.retryAfterMs) return now + err.retryAfterMs;
    if (provider.id === "cloudflare") return new Date(now).setUTCHours(24, 0, 0, 0);
    return now + 10 * 6e4;
  }
  if (err.type === ErrorType.RATE_LIMIT) return now + Math.min(err.retryAfterMs ?? 3e4, 10 * 6e4);
  if (err.type === ErrorType.AUTH || err.type === ErrorType.MODEL) return now + 5 * 6e4;
  return 0;
}
function providerStatus(env, providers = PROVIDERS, now = Date.now()) {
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
  return out.replace(/(Bearer\s+)[\w.\-]+/gi, "$1[REDACTED]").replace(/\b(gsk_|AIza)[\w\-]{6,}/g, "[REDACTED]").slice(0, 200);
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
var numberSetting = (value, fallback, min, max) => {
  const n = Number(value);
  return value !== void 0 && value !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
async function routeChat({ env, system, messages }, {
  providers = PROVIDERS,
  fetchImpl,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
  log = (entry) => console.log(JSON.stringify(entry)),
  requestId = crypto.randomUUID().slice(0, 8)
} = {}) {
  const timeoutMs = numberSetting(env.PROVIDER_TIMEOUT_MS, 2e4, 100, 6e4);
  const totalMs = numberSetting(env.TOTAL_TIMEOUT_MS, 5e4, 100, 12e4);
  const maxRetries = numberSetting(env.MAX_RETRIES, 1, 0, 3);
  const deadline = now() + totalMs;
  const trace = [];
  const record = (provider, outcome, extra = {}) => {
    const { detail, ...safe } = extra;
    trace.push({ provider: provider.id, name: provider.label, outcome, ...safe });
    log({
      time: new Date(now()).toISOString(),
      requestId,
      provider: provider.id,
      model: provider.model(env),
      outcome,
      ...safe,
      ...detail ? { detail: redact(detail, env) } : {}
    });
  };
  for (const provider of providers) {
    if (!provider.isConfigured(env)) {
      record(provider, "not_configured");
      continue;
    }
    const key = cooldownKey(provider, env);
    const cooling = cooldowns.get(key);
    if (cooling && cooling.until > now()) {
      record(provider, "cooldown", { reason: cooling.type });
      continue;
    }
    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      const remaining = deadline - now();
      if (remaining <= 0) return failure(trace, requestId, ErrorType.TIMEOUT);
      const started = now();
      try {
        const reply = await withTimeout(Math.min(timeoutMs, remaining), (signal) => provider.call({ env, system, messages, maxTokens: 1600, temperature: 0.65, signal, fetchImpl }));
        cooldowns.delete(key);
        record(provider, "success", { attempt, durationMs: now() - started });
        return {
          ok: true,
          reply,
          requestId,
          trace,
          provider: provider.id,
          providerName: provider.label,
          model: provider.model(env)
        };
      } catch (raw) {
        const err = raw instanceof ProviderError ? raw : new ProviderError(ErrorType.TRANSIENT, String(raw?.message || raw));
        record(provider, err.type, { attempt, status: err.status, durationMs: now() - started, detail: err.message });
        const wait = err.retryAfterMs ?? 400 * 2 ** (attempt - 1) + Math.floor(Math.random() * 100);
        const retry = RETRYABLE.has(err.type) && attempt <= maxRetries && wait <= MAX_RETRY_WAIT_MS && now() + wait < deadline;
        if (retry) {
          await sleep(wait);
          continue;
        }
        const until = cooldownUntil(provider, err, now());
        if (until) cooldowns.set(key, { until, type: err.type });
        break;
      }
    }
  }
  return failure(trace, requestId);
}
function failure(trace, requestId, forced) {
  const last = /* @__PURE__ */ new Map();
  for (const t of trace) last.set(t.provider, t);
  const tried = [...last.values()].filter((t) => t.outcome !== "not_configured");
  const types = new Set(tried.map((t) => t.outcome === "cooldown" ? t.reason : t.outcome));
  if (forced) types.add(forced);
  const only = (...allowed) => types.size > 0 && [...types].every((t) => allowed.includes(t));
  let code = "all_failed", status = 502;
  let message = "تعذّر على جميع مزوّدي الذكاء الاصطناعي الرد حالياً.";
  if (!tried.length && !forced) {
    code = "not_configured";
    status = 503;
    message = "لم يُضبط أي مزوّد ذكاء اصطناعي بعد. أضف ربط Workers AI أو مفتاح Groq أو Gemini (راجع README_AR.md).";
  } else if (only("quota", "rate_limit")) {
    code = "quota";
    status = 429;
    message = "بلغ جميع المزوّدين حدود الحصة المجانية. انتظر قليلاً أو حتى تتجدد الحصة اليومية.";
  } else if (only("auth")) {
    code = "auth";
    status = 502;
    message = "رفض المزوّدون مفاتيح API. تحقق من صحة المفاتيح في الإعدادات.";
  } else if (only("network")) {
    code = "network";
    status = 502;
    message = "تعذّر الاتصال بمزوّدي الذكاء. قد يكون الإنترنت أو الشبكة منقطعة؛ حاول مجدداً.";
  } else if (only("timeout")) {
    code = "timeout";
    status = 504;
    message = "استجابة المزوّدين بطيئة جداً وانتهت المهلة. حاول مرة أخرى.";
  }
  const summary = [...last.values()].map((t) => {
    const why = t.outcome === "cooldown" ? `${ERROR_LABELS_AR[t.reason]} (متخطّى مؤقتاً)` : ERROR_LABELS_AR[t.outcome];
    return `• ${t.name}: ${why}`;
  }).join("\n");
  return { ok: false, code, status, message: summary ? `${message}
${summary}` : message, requestId, trace };
}

// ../../out/HIGOKO_v0.3/functions/api/chat.js
var CHAT_SYSTEM = `You are HIGOKO, an independent AI assistant. Reply in the user's language, especially natural Arabic when the user writes Arabic. Be useful, direct, thoughtful, and honest. Do not claim to have browsed the web, executed code, created files, or tested software unless the system actually did so.`;
var GAME_SYSTEM = `You are HIGOKO Game Studio, a professional game design and development assistant. Help users design ambitious, technically realistic games. Reply in the user's language. For game requests, reason about the game loop, controls, mechanics, AI, scenes, assets, performance, milestones, and testing. Do not claim to have generated or tested a complete project unless that actually happened. Prefer concrete implementation steps over vague promises.`;
async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "صيغة الطلب غير صحيحة." }, { status: 400 });
  }
  const mode = body?.mode === "game" ? "game" : "chat";
  const incoming = Array.isArray(body?.messages) ? body.messages : [];
  if (!incoming.length || incoming.length > 24) {
    return Response.json({ error: "أرسل محادثة تحتوي من رسالة واحدة إلى 24 رسالة." }, { status: 400 });
  }
  const messages = [];
  let totalChars = 0;
  for (const item of incoming) {
    if (!item || !["user", "assistant"].includes(item.role) || typeof item.content !== "string") continue;
    const content = item.content.trim();
    if (!content || content.length > 6e3) continue;
    totalChars += content.length;
    messages.push({ role: item.role, content });
  }
  if (!messages.length || totalChars > 16e3) {
    return Response.json({ error: "حجم المحادثة أكبر من الحد التجريبي. ابدأ محادثة جديدة أو اختصر الرسائل." }, { status: 413 });
  }
  const result = await routeChat({
    env,
    system: mode === "game" ? GAME_SYSTEM : CHAT_SYSTEM,
    messages
  });
  if (!result.ok) {
    return Response.json(
      { error: result.message, code: result.code, requestId: result.requestId, trace: result.trace },
      { status: result.status }
    );
  }
  const { reply, model, provider, providerName, requestId, trace } = result;
  return Response.json({ reply, model, mode, provider, providerName, requestId, trace });
}

// ../../out/HIGOKO_v0.3/functions/api/health.js
async function onRequestGet({ env }) {
  const providers = providerStatus(env);
  const primary = providers.find((p) => p.configured && p.status === "ready") || providers.find((p) => p.configured);
  return Response.json({
    app: "HIGOKO",
    version: "0.3.0",
    status: "ok",
    aiReady: providers.some((p) => p.configured),
    model: (primary || providers[0]).model,
    providers
  });
}

// ../../entry.js
var entry_default = {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/chat") {
      return request.method === "POST" ? onRequestPost({ request, env }) : new Response("Method Not Allowed", { status: 405 });
    }
    if (pathname === "/api/health") return onRequestGet({ env });
    return env.ASSETS.fetch(request);
  }
};
export {
  entry_default as default
};
