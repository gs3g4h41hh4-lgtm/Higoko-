// اختبار من طرف إلى طرف: خادم HIGOKO المحلي + مزوّدون وهميون عبر شبكة حقيقية.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHigokoServer } from "../scripts/dev-server.mjs";
import { resetCooldowns } from "../functions/_lib/router.js";
import { createMock } from "./mock-providers.mjs";

const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${s.address().port}`)));
const mock = createMock();
let app, appUrl, mockUrl, env;
const originalLog = console.log;

before(async () => {
  console.log = () => {};
  mockUrl = await listen(mock.server);
  app = createHigokoServer({ loadEnv: () => env });
  appUrl = await listen(app);
});
after(() => { console.log = originalLog; app.close(); mock.server.closeAllConnections(); mock.server.close(); });
beforeEach(() => {
  resetCooldowns();
  Object.assign(mock.state, { cf: "ok", groq: "ok", gemini: "ok" });
  env = {
    CLOUDFLARE_ACCOUNT_ID: "acc", CLOUDFLARE_API_TOKEN: "tok-test", GROQ_API_KEY: "gsk_test", GEMINI_API_KEY: "g-test",
    CLOUDFLARE_BASE_URL: mockUrl, GROQ_BASE_URL: `${mockUrl}/openai/v1`, GEMINI_BASE_URL: `${mockUrl}/v1beta`,
    PROVIDER_TIMEOUT_MS: "400"
  };
});

const ask = async () => {
  const res = await fetch(`${appUrl}/api/chat`, { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "مرحبا" }] }) });
  return { status: res.status, ...(await res.json()) };
};

test("الطبيعي ثم الحصة ثم التحويل المتسلسل", async () => {
  assert.equal((await ask()).provider, "cloudflare");
  mock.state.cf = "quota";
  assert.equal((await ask()).provider, "groq");
  mock.state.groq = "quota";
  assert.equal((await ask()).provider, "gemini");
  mock.state.gemini = "quota";
  const all = await ask();
  assert.equal(all.status, 429);
  assert.equal(all.code, "quota");
});

test("مفاتيح خاطئة", async () => {
  Object.assign(mock.state, { cf: "badkey", groq: "badkey", gemini: "badkey" });
  assert.equal((await ask()).code, "auth");
});

test("استجابة بطيئة تتحول للتالي", async () => {
  mock.state.cf = "slow";
  const r = await ask();
  assert.equal(r.provider, "groq");
  assert.equal(r.trace[0].outcome, "timeout");
});

test("انقطاع الشبكة فعلياً (منفذ مغلق)", async () => {
  env.CLOUDFLARE_BASE_URL = env.GROQ_BASE_URL = env.GEMINI_BASE_URL = "http://127.0.0.1:1";
  const r = await ask();
  assert.equal(r.code, "network");
  assert.equal(r.trace.length, 6);
});

test("الخادم المحلي لا يقدّم ملفات المشروع الأخرى", async () => {
  for (const path of ["/wrangler.toml", "/.gitignore", "/scripts/keys.mjs", "/functions/api/chat.js", "/..%2f..%2fetc/passwd"]) {
    assert.equal((await fetch(appUrl + path)).status, 404, path);
  }
  for (const path of ["/", "/app.js", "/style.css", "/api/health"]) assert.equal((await fetch(appUrl + path)).status, 200, path);
});
