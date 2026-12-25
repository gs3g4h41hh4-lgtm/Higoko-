import { openAiCompatible } from "./openai-compatible.js";

export default openAiCompatible({
  id: "groq",
  label: "Groq",
  keyVar: "GROQ_API_KEY",
  modelVar: "GROQ_MODEL",
  defaultModel: "openai/gpt-oss-20b",
  baseUrlVar: "GROQ_BASE_URL",
  defaultBaseUrl: "https://api.groq.com/openai/v1",
  // نماذج gpt-oss "تفكّر" قبل الرد؛ نقلّل ذلك حتى لا يستهلك كل الرموز.
  extraBody: (model) => (model.includes("gpt-oss") ? { reasoning_effort: "low", include_reasoning: false } : {})
});
