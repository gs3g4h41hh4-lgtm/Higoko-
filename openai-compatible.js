import { postJson, requireText } from "../http.js";

// قالب لأي مزوّد يدعم واجهة OpenAI (مثل Groq). لإضافة مزوّد جديد استخدمه مباشرة.
export function openAiCompatible({ id, label, keyVar, modelVar, defaultModel, baseUrlVar, defaultBaseUrl, extraBody }) {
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
