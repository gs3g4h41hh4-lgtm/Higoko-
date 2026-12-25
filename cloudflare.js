import { ProviderError, ErrorType, classifyHttp } from "../errors.js";
import { postJson, requireText } from "../http.js";

const DEFAULT_MODEL = "@cf/google/gemma-4-26b-a4b-it";

// رموز Workers AI الداخلية (صفحة Errors في وثائق Cloudflare).
const CODE_TYPES = {
  3036: ErrorType.QUOTA,
  3040: ErrorType.TRANSIENT,
  3007: ErrorType.TIMEOUT,
  3008: ErrorType.TIMEOUT,
  3023: ErrorType.AUTH,
  3041: ErrorType.AUTH,
  5016: ErrorType.AUTH,
  5018: ErrorType.AUTH,
  5035: ErrorType.AUTH,
  10000: ErrorType.AUTH,
  3042: ErrorType.MODEL,
  5007: ErrorType.MODEL,
  5028: ErrorType.MODEL,
  3003: ErrorType.REQUEST,
  3006: ErrorType.REQUEST,
  5004: ErrorType.REQUEST
};

export function classifyCloudflare(code, message = "", status) {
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

export default {
  id: "cloudflare",
  label: "Cloudflare Workers AI",
  model: (env) => env.CLOUDFLARE_MODEL || DEFAULT_MODEL,
  // يعمل عبر الربط env.AI داخل Cloudflare، أو عبر REST خارجها.
  isConfigured: (env) => Boolean(env.AI || (env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN)),
  credential: (env) => (env.AI ? "binding" : env.CLOUDFLARE_API_TOKEN),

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
