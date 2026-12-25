// out/HIGOKO_v0.3/functions/_lib/errors.js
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

// out/HIGOKO_v0.3/functions/_lib/http.js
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

// out/HIGOKO_v0.3/functions/_lib/providers/cloudflare.js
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

// out/HIGOKO_v0.3/functions/_lib/providers/openai-compatible.js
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

// out/HIGOKO_v0.3/functions/_lib/providers/groq.js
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

// out/HIGOKO_v0.3/functions/_lib/providers/gemini.js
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

// out/HIGOKO_v0.3/functions/_lib/providers/index.js
var PROVIDERS = [cloudflare_default, groq_default, gemini_default];

// out/HIGOKO_v0.3/functions/_lib/router.js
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

// out/HIGOKO_v0.3/functions/api/chat.js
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

// out/HIGOKO_v0.3/functions/api/health.js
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

// entry-worker.js
var ASSETS = { "/": ['<!doctype html>\n<html lang="ar" dir="rtl" translate="no">\n<head>\n  <meta charset="utf-8">\n  <meta name="google" content="notranslate">\n  <meta name="viewport" content="width=device-width,initial-scale=1">\n  <meta name="theme-color" content="#090b13">\n  <title>HIGOKO AI</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <div class="app-shell">\n    <aside class="sidebar" id="sidebar">\n      <div class="brand"><div class="brand-mark">H</div><div><b>HIGOKO</b><small>AI WORKSPACE</small></div></div>\n      <button class="new-chat" id="newChat">＋ محادثة جديدة</button>\n      <div class="side-label">مساحة العمل</div>\n      <button class="nav-item active" data-mode="chat"><span>✦</span> HIGOKO Chat</button>\n      <button class="nav-item" data-mode="game"><span>▣</span> Game Studio <em>BETA</em></button>\n      <div class="side-bottom">\n        <div class="status-dot"><i></i><span id="connectionText">فحص الاتصال...</span></div>\n        <div class="version">HIGOKO v0.3 · Prototype</div>\n      </div>\n    </aside>\n\n    <main class="main">\n      <header class="topbar">\n        <button class="mobile-brand" id="menuToggle">☰ <b>HIGOKO</b></button>\n        <div class="mode-title"><span id="modeIcon">✦</span><b id="modeTitle">HIGOKO Chat</b><small id="modeSubtitle">مساعدك الذكي</small></div>\n        <div class="top-actions"><span class="free-pill">FREE PROTOTYPE</span><button class="icon-btn" id="clearChat" title="مسح المحادثة">⌫</button></div>\n      </header>\n\n      <section class="workspace">\n        <div class="welcome" id="welcome">\n          <div class="hero-orb"><div class="orb-core">H</div></div>\n          <div class="eyebrow">THINK. BUILD. CREATE.</div>\n          <h1>أهلاً بك في <span>HIGOKO</span></h1>\n          <p id="welcomeText">مساحة واحدة للتفكير، التعلّم، وصناعة الأفكار.</p>\n          <div class="suggestions" id="suggestions">\n            <button class="suggestion" data-prompt="اشرح لي فكرة الذكاء الاصطناعي بطريقة بسيطة"><b>✧</b><span>اشرح لي مفهوماً صعباً</span><small>تبسيط وتعلّم</small></button>\n            <button class="suggestion" data-prompt="ساعدني في كتابة خطة لمشروع برمجي"><b>⌘</b><span>خطط لمشروع برمجي</span><small>من الفكرة إلى التنفيذ</small></button>\n            <button class="suggestion" data-prompt="أعطني أفكاراً إبداعية لمشروع جديد"><b>◇</b><span>ابتكر فكرة جديدة</span><small>عصف ذهني</small></button>\n          </div>\n        </div>\n        <div class="messages" id="messages" aria-live="polite"></div>\n      </section>\n\n      <footer class="composer-wrap">\n        <div class="composer">\n          <textarea id="prompt" rows="1" placeholder="اكتب رسالتك إلى HIGOKO..." aria-label="رسالتك"></textarea>\n          <button id="send" class="send-btn" aria-label="إرسال">↑</button>\n        </div>\n        <div class="composer-note">قد يخطئ الذكاء الاصطناعي؛ راجع المعلومات المهمة. <span>HIGOKO v0.3</span></div>\n      </footer>\n    </main>\n  </div>\n  <div class="toast" id="toast"></div>\n  <script src="app.js"><\/script>\n</body>\n</html>', "text/html"], "/index.html": ['<!doctype html>\n<html lang="ar" dir="rtl" translate="no">\n<head>\n  <meta charset="utf-8">\n  <meta name="google" content="notranslate">\n  <meta name="viewport" content="width=device-width,initial-scale=1">\n  <meta name="theme-color" content="#090b13">\n  <title>HIGOKO AI</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <div class="app-shell">\n    <aside class="sidebar" id="sidebar">\n      <div class="brand"><div class="brand-mark">H</div><div><b>HIGOKO</b><small>AI WORKSPACE</small></div></div>\n      <button class="new-chat" id="newChat">＋ محادثة جديدة</button>\n      <div class="side-label">مساحة العمل</div>\n      <button class="nav-item active" data-mode="chat"><span>✦</span> HIGOKO Chat</button>\n      <button class="nav-item" data-mode="game"><span>▣</span> Game Studio <em>BETA</em></button>\n      <div class="side-bottom">\n        <div class="status-dot"><i></i><span id="connectionText">فحص الاتصال...</span></div>\n        <div class="version">HIGOKO v0.3 · Prototype</div>\n      </div>\n    </aside>\n\n    <main class="main">\n      <header class="topbar">\n        <button class="mobile-brand" id="menuToggle">☰ <b>HIGOKO</b></button>\n        <div class="mode-title"><span id="modeIcon">✦</span><b id="modeTitle">HIGOKO Chat</b><small id="modeSubtitle">مساعدك الذكي</small></div>\n        <div class="top-actions"><span class="free-pill">FREE PROTOTYPE</span><button class="icon-btn" id="clearChat" title="مسح المحادثة">⌫</button></div>\n      </header>\n\n      <section class="workspace">\n        <div class="welcome" id="welcome">\n          <div class="hero-orb"><div class="orb-core">H</div></div>\n          <div class="eyebrow">THINK. BUILD. CREATE.</div>\n          <h1>أهلاً بك في <span>HIGOKO</span></h1>\n          <p id="welcomeText">مساحة واحدة للتفكير، التعلّم، وصناعة الأفكار.</p>\n          <div class="suggestions" id="suggestions">\n            <button class="suggestion" data-prompt="اشرح لي فكرة الذكاء الاصطناعي بطريقة بسيطة"><b>✧</b><span>اشرح لي مفهوماً صعباً</span><small>تبسيط وتعلّم</small></button>\n            <button class="suggestion" data-prompt="ساعدني في كتابة خطة لمشروع برمجي"><b>⌘</b><span>خطط لمشروع برمجي</span><small>من الفكرة إلى التنفيذ</small></button>\n            <button class="suggestion" data-prompt="أعطني أفكاراً إبداعية لمشروع جديد"><b>◇</b><span>ابتكر فكرة جديدة</span><small>عصف ذهني</small></button>\n          </div>\n        </div>\n        <div class="messages" id="messages" aria-live="polite"></div>\n      </section>\n\n      <footer class="composer-wrap">\n        <div class="composer">\n          <textarea id="prompt" rows="1" placeholder="اكتب رسالتك إلى HIGOKO..." aria-label="رسالتك"></textarea>\n          <button id="send" class="send-btn" aria-label="إرسال">↑</button>\n        </div>\n        <div class="composer-note">قد يخطئ الذكاء الاصطناعي؛ راجع المعلومات المهمة. <span>HIGOKO v0.3</span></div>\n      </footer>\n    </main>\n  </div>\n  <div class="toast" id="toast"></div>\n  <script src="app.js"><\/script>\n</body>\n</html>', "text/html"], "/app.js": ['// HIGOKO v0.3 — same-origin API مع تعدد المزوّدين\nconst $ = (id) => document.getElementById(id);\nlet mode = "chat";\nlet history = [];\nlet busy = false;\n\nfunction toast(message){\n  const el=$("toast"); el.textContent=message; el.classList.add("show");\n  setTimeout(()=>el.classList.remove("show"),3200);\n}\nfunction setMode(next){\n  mode=next; history=[]; $("messages").innerHTML=""; $("welcome").style.display="block";\n  document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("active",b.dataset.mode===mode));\n  $("modeTitle").textContent=mode==="game"?"HIGOKO Game Studio":"HIGOKO Chat";\n  $("modeSubtitle").textContent=mode==="game"?"حوّل فكرتك إلى خطة لعبة":"مساعدك الذكي";\n  $("modeIcon").textContent=mode==="game"?"▣":"✦";\n  $("welcomeText").textContent=mode==="game"?"صف اللعبة التي تحلم بصناعتها، ولنحوّلها إلى خطة تطوير عملية.":"مساحة واحدة للتفكير، التعلّم، وصناعة الأفكار.";\n  const prompts=mode==="game"?[\n    ["▣","صمّم لعبة جديدة","الفكرة إلى خطة","أريد لعبة مغامرات ثلاثية الأبعاد في عالم مفتوح"],\n    ["⌘","خطط للعبة Godot","المشاهد والأنظمة","ضع خطة مشروع لعبة Godot للهاتف"],\n    ["◇","طوّر فكرة لعبتي","تحسين التصميم","ساعدني في تصميم أسلوب لعب ممتع ومتوازن"]\n  ]:[\n    ["✧","اشرح لي مفهوماً صعباً","تبسيط وتعلّم","اشرح لي فكرة الذكاء الاصطناعي بطريقة بسيطة"],\n    ["⌘","خطط لمشروع برمجي","من الفكرة إلى التنفيذ","ساعدني في كتابة خطة لمشروع برمجي"],\n    ["◇","ابتكر فكرة جديدة","عصف ذهني","أعطني أفكاراً إبداعية لمشروع جديد"]\n  ];\n  $("suggestions").innerHTML=prompts.map(p=>`<button class="suggestion" data-prompt="${p[3]}"><b>${p[0]}</b><span>${p[1]}</span><small>${p[2]}</small></button>`).join("");\n  $("prompt").placeholder=mode==="game"?"صف اللعبة التي تريد بناءها...":"اكتب رسالتك إلى HIGOKO...";\n  $("sidebar").classList.remove("open");\n}\nfunction addMessage(role,text){\n  const row=document.createElement("div"); row.className=`message ${role}`;\n  const avatar=document.createElement("div"); avatar.className="avatar"; avatar.textContent=role==="user"?"أنت":"H";\n  const bubble=document.createElement("div"); bubble.className="bubble"; bubble.textContent=text;\n  row.append(avatar,bubble); $("messages").append(row); row.scrollIntoView({behavior:"smooth",block:"end"});\n  return bubble;\n}\nconst OUTCOMES={success:"نجح",network:"تعذّر الاتصال",timeout:"انتهت المهلة",auth:"مشكلة في المفتاح",quota:"نفدت الحصة",rate_limit:"حد الطلبات",transient:"خطأ مؤقت",model_unavailable:"النموذج غير متاح",request_rejected:"رُفض الطلب",not_configured:"غير مُعدّ",cooldown:"متخطّى مؤقتاً"};\n// سجل صغير أسفل الرد: أي مزوّد أجاب وما حدث قبله (بدون أي مفاتيح).\nfunction addTrace(bubble,data){\n  if(!data.providerName||!Array.isArray(data.trace))return;\n  const box=document.createElement("details"); box.className="trace";\n  const title=document.createElement("summary");\n  const switched=data.trace.some(t=>t.provider!==data.provider&&t.outcome!=="not_configured");\n  title.textContent=`عبر ${data.providerName}${switched?" · بعد التحويل التلقائي":""}`;\n  const list=document.createElement("ul");\n  data.trace.forEach(t=>{const li=document.createElement("li");li.textContent=`${t.name}: ${OUTCOMES[t.outcome]||t.outcome}${t.attempt>1?` (محاولة ${t.attempt})`:""}`;list.append(li)});\n  box.append(title,list); bubble.append(box);\n}\nasync function send(text){\n  text=(text||$("prompt").value).trim(); if(!text||busy)return;\n  if(text.length>6000){toast("الرسالة طويلة جداً. اختصرها إلى 6000 حرف.");return;}\n  busy=true; $("send").disabled=true; $("prompt").value=""; $("welcome").style.display="none";\n  history.push({role:"user",content:text}); addMessage("user",text);\n  const loading=document.createElement("div"); loading.className="typing"; loading.textContent="HIGOKO يفكر..."; $("messages").append(loading);\n  const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),65000);\n  try{\n    // الخادم يقبل 24 رسالة كحد أقصى؛ نرسل الأحدث فقط حتى لا تتوقف المحادثات الطويلة.\n    const res=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messages:history.slice(-23),mode}),signal:controller.signal});\n    const data=await res.json().catch(()=>({error:`رد غير متوقع من الخادم (${res.status}).`}));\n    if(!res.ok)throw new Error(data.error||data.detail||"حدث خطأ أثناء الاتصال.");\n    const reply=data.reply||data.response||"لم يصل رد من النموذج.";\n    history.push({role:"assistant",content:reply}); loading.remove(); addTrace(addMessage("assistant",reply),data);\n  }catch(err){\n    loading.remove();\n    const msg=err.name==="AbortError"?"تأخر الرد أكثر من اللازم. حاول مرة أخرى."\n      :err instanceof TypeError?"تعذّر الوصول إلى خادم HIGOKO. تحقق من اتصال الإنترنت ومن أن الخادم يعمل."\n      :err.message;\n    addMessage("assistant",msg); toast(msg.split("\\n")[0]); history.pop();\n  }finally{clearTimeout(timer);busy=false;$("send").disabled=false;$("prompt").focus();}\n}\ndocument.querySelectorAll(".nav-item").forEach(b=>b.addEventListener("click",()=>setMode(b.dataset.mode)));\n$("newChat").addEventListener("click",()=>{history=[];$("messages").innerHTML="";$("welcome").style.display="block";$("sidebar").classList.remove("open")});\n$("clearChat").addEventListener("click",()=>{history=[];$("messages").innerHTML="";$("welcome").style.display="block"});\n$("send").addEventListener("click",()=>send());\n$("prompt").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send()}});\n$("prompt").addEventListener("input",e=>{e.target.style.height="auto";e.target.style.height=Math.min(e.target.scrollHeight,180)+"px"});\n$("suggestions").addEventListener("click",e=>{const b=e.target.closest("[data-prompt]");if(b)send(b.dataset.prompt)});\n$("menuToggle").addEventListener("click",()=>$("sidebar").classList.toggle("open"));\nasync function health(){\n  try{const r=await fetch("/api/health");if(!r.ok)throw 0;const d=await r.json();\n    $("connectionText").textContent=d.aiReady?"متصل · HIGOKO Core":"الموقع يعمل · الذكاء يحتاج إعداداً";\n    if(d.aiReady)$("connectionText").parentElement.classList.add("online");\n  }catch{$("connectionText").textContent="تعذّر فحص الخادم";}\n}\nhealth(); setMode("chat");\n', "text/javascript"], "/style.css": ["@import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=Inter:wght@400;500;600;700;800&display=swap');\n:root{color-scheme:dark;--bg:#090b13;--panel:#0e1220;--panel2:#13192a;--line:#222a3e;--muted:#8d96ad;--text:#f4f6ff;--violet:#9273ff;--cyan:#4dd9df}\n*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:'IBM Plex Sans Arabic',Inter,sans-serif;min-height:100vh}.app-shell{display:flex;min-height:100vh}.sidebar{width:260px;background:#0b0e18;border-left:1px solid var(--line);padding:24px 16px;display:flex;flex-direction:column;flex-shrink:0}.brand{display:flex;align-items:center;gap:12px;padding:0 8px 30px}.brand-mark{width:42px;height:42px;border-radius:14px;display:grid;place-items:center;background:linear-gradient(135deg,#9a72ff,#4bd6df);color:#080b14;font:800 25px Inter;box-shadow:0 0 28px #8c6bff44}.brand b{font:800 18px Inter;letter-spacing:2px;display:block}.brand small{font:10px Inter;letter-spacing:2px;color:var(--muted)}button{font:inherit;cursor:pointer}.new-chat{width:100%;border:1px solid #51427e;background:#211b36;color:#e9e2ff;padding:12px;border-radius:12px;text-align:right;margin-bottom:30px}.side-label{font-size:12px;color:#68728b;padding:0 10px 10px}.nav-item{border:0;background:transparent;color:#aeb6ca;text-align:right;padding:12px;border-radius:10px;margin:2px 0}.nav-item span{margin-left:10px;color:#a48bff}.nav-item.active{background:#1a1d30;color:white}.nav-item em{font:9px Inter;color:#7ee2dc;border:1px solid #286365;border-radius:5px;padding:2px 5px;margin-right:7px}.side-bottom{margin-top:auto;color:var(--muted);font-size:11px}.status-dot{display:flex;align-items:center;gap:8px;padding:12px}.status-dot i{width:7px;height:7px;border-radius:50%;background:#e6b65d;box-shadow:0 0 10px #e6b65d}.status-dot.online i{background:#53d6a1;box-shadow:0 0 10px #53d6a1}.version{border-top:1px solid var(--line);padding:14px 8px 0;direction:ltr;text-align:left;font-family:Inter}\n.main{flex:1;display:flex;flex-direction:column;min-width:0}.topbar{height:76px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;padding:0 34px}.mode-title{display:flex;align-items:center;gap:10px}.mode-title>span{color:var(--violet);font-size:21px}.mode-title b{font-size:15px}.mode-title small{color:var(--muted);font-size:12px;margin-right:5px}.top-actions{display:flex;align-items:center;gap:14px}.free-pill{font:9px Inter;letter-spacing:1px;color:#7ce0d9;border:1px solid #285b61;border-radius:30px;padding:7px 10px}.icon-btn{background:transparent;border:1px solid var(--line);color:#aab2c7;border-radius:9px;width:34px;height:34px}.mobile-brand{display:none;background:none;border:0;color:white}.workspace{width:min(900px,100%);margin:0 auto;flex:1;display:flex;flex-direction:column;padding:24px 28px 10px;overflow-y:auto}.welcome{text-align:center;margin:auto 0;padding:30px 0}.hero-orb{width:88px;height:88px;margin:0 auto 25px;border-radius:28px;background:radial-gradient(circle at 30% 20%,#4bd9df55,transparent 50%),linear-gradient(145deg,#282047,#111827);border:1px solid #51447d;display:grid;place-items:center;box-shadow:0 0 65px #8b70ff22;transform:rotate(-7deg)}.orb-core{font:800 43px Inter;background:linear-gradient(135deg,#c2aaff,#63e1df);color:transparent;background-clip:text;transform:rotate(7deg)}.eyebrow{font:10px Inter;letter-spacing:4px;color:#9a86e7}.welcome h1{font-size:clamp(26px,4vw,39px);margin:12px 0}.welcome h1 span{background:linear-gradient(90deg,#a88aff,#5bd8dc);color:transparent;background-clip:text;font-family:Inter}.welcome p{color:var(--muted);font-size:14px;margin:0 0 28px}.suggestions{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;max-width:700px;margin:auto}.suggestion{background:linear-gradient(145deg,#141a2b,#101522);border:1px solid var(--line);border-radius:14px;padding:16px;text-align:right;color:white;display:flex;flex-direction:column;gap:5px;transition:.2s}.suggestion:hover{border-color:#7662bd;transform:translateY(-2px)}.suggestion b{font-size:20px;color:#a58aff}.suggestion span{font-size:13px}.suggestion small{color:var(--muted);font-size:11px}.messages{display:flex;flex-direction:column;gap:20px;padding:15px 0 30px}.message{display:flex;gap:12px;max-width:100%}.message.user{flex-direction:row-reverse}.avatar{width:30px;height:30px;flex:0 0 30px;border-radius:10px;background:#27213f;color:#c9b9ff;display:grid;place-items:center;font:700 13px Inter}.user .avatar{background:#1b3440;color:#7be0df}.bubble{max-width:min(760px,calc(100% - 44px));padding:13px 16px;border:1px solid var(--line);border-radius:15px;background:#111725;font-size:14px;line-height:1.9;white-space:pre-wrap;overflow-wrap:anywhere}.user .bubble{background:#1a2032}.typing{color:var(--muted);font-size:13px;padding:12px}.composer-wrap{width:min(850px,calc(100% - 48px));margin:0 auto;padding:12px 0 20px}.composer{display:flex;align-items:flex-end;gap:10px;padding:12px 13px;background:#111625;border:1px solid #303951;border-radius:17px;box-shadow:0 10px 40px #0004}.composer:focus-within{border-color:#7561b6}.composer textarea{flex:1;resize:none;max-height:180px;background:none;border:0;outline:0;color:white;font:14px 'IBM Plex Sans Arabic';line-height:1.7;padding:4px 2px}.send-btn{width:36px;height:36px;border:0;border-radius:11px;background:linear-gradient(135deg,#9a78ff,#53d6dc);color:#080b13;font-size:23px;font-weight:bold}.send-btn:disabled{opacity:.4;cursor:wait}.composer-note{display:flex;justify-content:space-between;color:#68728a;font-size:10px;padding:9px 5px}.composer-note span{direction:ltr;font-family:Inter}.toast{position:fixed;bottom:24px;left:50%;transform:translate(-50%,20px);opacity:0;background:#252d42;border:1px solid #3b4660;border-radius:10px;padding:10px 16px;font-size:12px;transition:.25s;pointer-events:none}.toast.show{opacity:1;transform:translate(-50%,0)}\n@media(max-width:760px){.sidebar{position:fixed;z-index:5;right:-270px;top:0;bottom:0;transition:.25s;box-shadow:0 0 0 100vmax #0000}.sidebar.open{right:0;box-shadow:0 0 0 100vmax #0008}.topbar{height:64px;padding:0 15px}.mobile-brand{display:block}.mode-title{display:none}.free-pill{font-size:8px}.workspace{padding:12px 15px}.welcome{padding:22px 0}.suggestions{grid-template-columns:1fr;max-width:400px}.suggestion{padding:12px;display:grid;grid-template-columns:30px 1fr;align-items:center}.suggestion b{grid-row:span 2}.composer-wrap{width:calc(100% - 26px)}.composer-note{font-size:9px}.message{gap:8px}.bubble{font-size:13px}}\n.trace{margin-top:8px;border-top:1px solid var(--line);padding-top:4px;font-size:10px;color:var(--muted);white-space:normal}.trace summary{cursor:pointer}.trace ul{margin:4px 0 0;padding-inline-start:16px}.toast{max-width:min(520px,calc(100% - 32px));white-space:pre-line}\n", "text/css"] };
var entry_worker_default = {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/chat") {
      return request.method === "POST" ? onRequestPost({ request, env }) : new Response("Method Not Allowed", { status: 405 });
    }
    if (pathname === "/api/health") return onRequestGet({ env });
    const file = ASSETS[pathname];
    if (!file) return new Response("Not Found", { status: 404 });
    return new Response(file[0], { headers: { "Content-Type": `${file[1]}; charset=utf-8`, "Cache-Control": "no-cache" } });
  }
};
export {
  entry_worker_default as default
};
