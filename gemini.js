import { ProviderError, ErrorType, classifyHttp } from "../errors.js";
import { postJson, requireText, parseRetryAfter } from "../http.js";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";

function classifyGemini(status, body, text, retryAfterMs) {
  const error = body?.error;
  const details = JSON.stringify(error?.details || []);
  // Google يعيد المفتاح الخاطئ بحالة 400 وليس 401.
  if (/API_KEY_INVALID|API key not valid|API key expired/i.test(details + (error?.message || text))) {
    return new ProviderError(ErrorType.AUTH, error?.message || "invalid API key", { status });
  }
  const delay = details.match(/"retryDelay":"([\d.]+)s"/)?.[1];
  return classifyHttp(status, `${error?.message || text} ${details}`, delay ? parseRetryAfter(delay) : retryAfterMs);
}

export default {
  id: "gemini",
  label: "Google Gemini",
  model: (env) => env.GEMINI_MODEL || DEFAULT_MODEL,
  isConfigured: (env) => Boolean(env.GEMINI_API_KEY),
  credential: (env) => env.GEMINI_API_KEY,

  async call({ env, system, messages, maxTokens, signal, fetchImpl }) {
    const base = env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta";
    const data = await postJson(`${base}/models/${encodeURIComponent(this.model(env))}:generateContent`, {
      headers: { "x-goog-api-key": env.GEMINI_API_KEY }, // في الترويسة، لا في الرابط
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        generationConfig: { maxOutputTokens: maxTokens } // Gemini 3 يوصي بترك temperature الافتراضية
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
