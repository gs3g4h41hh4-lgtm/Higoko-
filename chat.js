import { routeChat } from "../_lib/router.js";

const CHAT_SYSTEM = `You are HIGOKO, an independent AI assistant. Reply in the user's language, especially natural Arabic when the user writes Arabic. Be useful, direct, thoughtful, and honest. Do not claim to have browsed the web, executed code, created files, or tested software unless the system actually did so.`;
const GAME_SYSTEM = `You are HIGOKO Game Studio, a professional game design and development assistant. Help users design ambitious, technically realistic games. Reply in the user's language. For game requests, reason about the game loop, controls, mechanics, AI, scenes, assets, performance, milestones, and testing. Do not claim to have generated or tested a complete project unless that actually happened. Prefer concrete implementation steps over vague promises.`;

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); }
  catch { return Response.json({ error: "صيغة الطلب غير صحيحة." }, { status: 400 }); }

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
    if (!content || content.length > 6000) continue;
    totalChars += content.length;
    messages.push({ role: item.role, content });
  }
  if (!messages.length || totalChars > 16000) {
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
