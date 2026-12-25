import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { routeChat, resetCooldowns } from "../functions/_lib/router.js";
import { onRequestPost } from "../functions/api/chat.js";
import { onRequestGet } from "../functions/api/health.js";

beforeEach(() => resetCooldowns());

const KEYS = { GROQ_API_KEY: "gsk_SECRET_groq_1234567890", GEMINI_API_KEY: "AIzaSECRET_gemini_1234567890" };
const json = (status, body, headers) => new Response(JSON.stringify(body), { status, headers });
const groqOk = () => json(200, { choices: [{ message: { content: "رد من Groq" } }] });
const geminiOk = () => json(200, { candidates: [{ content: { parts: [{ text: "رد من Gemini" }] } }] });

function setup({ cf = () => ({ response: "رد من Cloudflare" }), groq = groqOk, gemini = geminiOk, env = {} } = {}) {
  const calls = { cf: 0, groq: 0, gemini: 0 };
  const logs = [];
  const fullEnv = { AI: { run: async () => { calls.cf++; return cf(calls.cf); } }, ...KEYS, ...env };
  const fetchImpl = async (url, init) => {
    const id = String(url).includes("groq") ? "groq" : "gemini";
    calls[id]++;
    return (id === "groq" ? groq : gemini)(calls[id], init);
  };
  const run = (opts = {}) => routeChat(
    { env: fullEnv, system: "s", messages: [{ role: "user", content: "مرحبا" }] },
    { fetchImpl, sleep: async () => {}, log: (e) => logs.push(e), ...opts }
  );
  return { run, calls, logs, env: fullEnv };
}
const cfQuota = () => { throw new Error("3036: You have used up your daily free allocation of 10,000 neurons."); };
const offline = () => { throw new TypeError("fetch failed"); };

test("1) Cloudflare يعمل بشكل طبيعي ولا يُستدعى غيره", async () => {
  const t = setup();
  const r = await t.run();
  assert.equal(r.provider, "cloudflare");
  assert.deepEqual(t.calls, { cf: 1, groq: 0, gemini: 0 });
});

test("2+3) انتهاء حصة Cloudflare: Groq يرد، دون إعادة محاولة", async () => {
  const t = setup({ cf: cfQuota });
  const r = await t.run();
  assert.equal(r.provider, "groq");
  assert.equal(r.trace[0].outcome, "quota");
  assert.deepEqual(t.calls, { cf: 1, groq: 1, gemini: 0 });
  const again = await t.run();
  assert.equal(again.trace[0].outcome, "cooldown");
  assert.equal(t.calls.cf, 1, "لا يُعاد طلب مزوّد نفدت حصته");
});

test("4) Gemini يعمل بعد فشل المزوّدين السابقين", async () => {
  const t = setup({ cf: cfQuota, groq: () => json(429, { error: { message: "Limit on tokens per day (TPD) reached" } }) });
  const r = await t.run();
  assert.equal(r.provider, "gemini");
  assert.equal(r.reply, "رد من Gemini");
  assert.deepEqual(t.calls, { cf: 1, groq: 1, gemini: 1 });
});

test("5) جميع المزوّدين غير متاحين: رسالة واضحة وعدد طلبات محدود", async () => {
  const down = () => json(503, { error: { message: "unavailable" } });
  const t = setup({ cf: () => { throw new Error("3040: Out of capacity"); }, groq: down, gemini: down });
  const r = await t.run();
  assert.equal(r.ok, false);
  assert.match(r.message, /جميع مزوّدي/);
  assert.match(r.message, /Cloudflare[\s\S]*Groq[\s\S]*Gemini/);
  assert.deepEqual(t.calls, { cf: 2, groq: 2, gemini: 2 });
});

test("6) مفتاح API غير صحيح: لا إعادة محاولة ثم تحويل", async () => {
  const badGroq = () => json(401, { error: { message: "Invalid API Key" } });
  const badGemini = () => json(400, { error: { message: "API key not valid.", details: [{ reason: "API_KEY_INVALID" }] } });
  const one = setup({ cf: cfQuota, groq: badGroq });
  assert.equal((await one.run()).provider, "gemini");
  assert.equal(one.calls.groq, 1);
  resetCooldowns();
  const all = setup({ cf: () => { throw new Error("5018: Account not allowed"); }, groq: badGroq, gemini: badGemini });
  const r = await all.run();
  assert.equal(r.code, "auth");
  assert.deepEqual(all.calls, { cf: 1, groq: 1, gemini: 1 });
});

test("تغيير المفتاح يلغي التخطي المؤقت فوراً", async () => {
  const t = setup({ cf: cfQuota, groq: (n) => (n === 1 ? json(401, {}) : groqOk()) });
  assert.equal((await t.run()).provider, "gemini");
  t.env.GROQ_API_KEY = "gsk_new_key_000000";
  assert.equal((await t.run()).provider, "groq");
});

test("7) انقطاع الإنترنت: إعادة واحدة لكل مزوّد ثم رسالة اتصال", async () => {
  const t = setup({ cf: () => { throw new Error("Network connection lost."); }, groq: offline, gemini: offline });
  const r = await t.run();
  assert.equal(r.code, "network");
  assert.deepEqual(t.calls, { cf: 2, groq: 2, gemini: 2 });
});

test("خطأ مؤقت يُصلحه Retry دون تحويل", async () => {
  const t = setup({ cf: (n) => { if (n === 1) throw new Error("3040: Out of capacity"); return { response: "ok" }; } });
  const r = await t.run();
  assert.equal(r.provider, "cloudflare");
  assert.equal(t.calls.cf, 2);
  assert.equal(t.calls.groq, 0);
});

test("429 مع retry-after قصير يُعاد، ومع طويل ينتقل فوراً", async () => {
  const limited = (s) => json(429, { error: { message: "requests per minute" } }, { "retry-after": s });
  const short = setup({ cf: cfQuota, groq: (n) => (n === 1 ? limited("1") : groqOk()) });
  assert.equal((await short.run()).provider, "groq");
  resetCooldowns();
  const long = setup({ cf: cfQuota, groq: () => limited("120") });
  assert.equal((await long.run()).provider, "gemini");
  assert.equal(long.calls.groq, 1);
});

test("8) استجابة بطيئة: مهلة ثم تحويل، وإلغاء الطلب", async () => {
  let aborted = false;
  const hang = (_n, init) => new Promise((_res, rej) => init.signal.addEventListener("abort", () => { aborted = true; rej(new Error("aborted")); }));
  const t = setup({ cf: () => new Promise(() => {}), groq: hang, env: { PROVIDER_TIMEOUT_MS: "150" } });
  const r = await t.run();
  assert.equal(r.provider, "gemini");
  assert.deepEqual(r.trace.map((x) => x.outcome), ["timeout", "timeout", "success"]);
  assert.ok(aborted);
});

test("المهلة الكلية تمنع الانتظار الطويل", async () => {
  const never = () => new Promise(() => {});
  const t = setup({ cf: never, groq: never, gemini: never, env: { PROVIDER_TIMEOUT_MS: "200", TOTAL_TIMEOUT_MS: "300" } });
  const r = await t.run();
  assert.equal(r.code, "timeout");
  assert.equal(t.calls.gemini, 0);
});

test("نموذج موقوف (410 / 5028) ينتقل للتالي", async () => {
  const t = setup({ cf: () => { throw new Error("5028: This model was deprecated"); } });
  const r = await t.run();
  assert.equal(r.trace[0].outcome, "model_unavailable");
  assert.equal(r.provider, "groq");
});

test("المفاتيح لا تظهر في السجلات أو الردود", async () => {
  const leak = () => json(401, { error: { message: `bad key ${KEYS.GROQ_API_KEY} Bearer ${KEYS.GEMINI_API_KEY}` } });
  const t = setup({ cf: cfQuota, groq: leak, gemini: leak });
  const r = await t.run();
  const everything = JSON.stringify([r, t.logs]);
  assert.ok(!everything.includes("SECRET"), everything);
  assert.ok(t.logs.every((l) => l.requestId && l.provider && l.outcome));
});

test("لا مزوّد مُعدّ: رسالة إعداد", async () => {
  const res = await onRequestPost({ env: {}, request: new Request("http://x", { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) }) });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, "not_configured");
});

test("ميزات v0.2 باقية: التحقق من الطلب ووضع Game Studio", async () => {
  let system;
  const env = { AI: { run: async (_m, input) => { system = input.messages[0].content; return { choices: [{ message: { content: "ok" } }] }; } } };
  const post = (body) => onRequestPost({ env, request: new Request("http://x", { method: "POST", body }) });
  const res = await post(JSON.stringify({ mode: "game", messages: [{ role: "user", content: "لعبة" }] }));
  assert.equal((await res.json()).mode, "game");
  assert.match(system, /Game Studio/);
  assert.equal((await post("{bad")).status, 400);
  assert.equal((await post(JSON.stringify({ messages: [] }))).status, 400);
  assert.equal((await post(JSON.stringify({ messages: Array(3).fill({ role: "user", content: "x".repeat(6000) }) }))).status, 413);
});

test("health لا يكشف المفاتيح", async () => {
  const body = await (await onRequestGet({ env: KEYS })).text();
  assert.ok(!body.includes("SECRET"));
  const data = JSON.parse(body);
  assert.equal(data.version, "0.3.0");
  assert.equal(data.aiReady, true);
  assert.deepEqual(data.providers.map((p) => p.configured), [false, true, true]);
});
