const MODEL = "@cf/meta/llama-3.1-8b-instruct";
const CHAT_SYSTEM = `You are HIGOKO, an independent AI assistant. Reply in the user's language, especially natural Arabic when the user writes Arabic. Be useful, direct, thoughtful, and honest. Do not claim to have browsed the web, executed code, created files, or tested software unless the system actually did so.`;
const GAME_SYSTEM = `You are HIGOKO Game Studio, a professional game design and development assistant. Help users design ambitious, technically realistic games. Reply in the user's language. For game requests, reason about the game loop, controls, mechanics, AI, scenes, assets, performance, milestones, and testing. Do not claim to have generated or tested a complete project unless that actually happened. Prefer concrete implementation steps over vague promises.`;

export async function onRequestPost({ request, env }) {
  if (!env.AI) {
    return Response.json({ error: "ربط Workers AI غير مفعّل بعد. أكمل خطوة إضافة AI Binding في إعدادات Cloudflare." }, { status: 503 });
  }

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

  try {
    const result = await env.AI.run(MODEL, {
      messages: [
        { role: "system", content: mode === "game" ? GAME_SYSTEM : CHAT_SYSTEM },
        ...messages
      ],
      max_tokens: 1200,
      temperature: 0.65
    });

    const reply = result?.response || result?.result?.response || "";
    if (!reply) throw new Error("EMPTY_MODEL_RESPONSE");
    return Response.json({ reply, model: MODEL, mode });
  } catch (err) {
    return Response.json({
      error: "تعذّر الحصول على رد من نموذج HIGOKO حالياً. قد يكون الحد المجاني اليومي انتهى أو النموذج مشغولاً. جرّب لاحقاً.",
      diagnostic: String(err?.message || "AI_ERROR").slice(0, 160)
    }, { status: 502 });
  }
}
