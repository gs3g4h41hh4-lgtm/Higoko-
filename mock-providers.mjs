// خادم وهمي يقلّد الثلاثة عبر HTTP حقيقي. السيناريو لكل مزوّد: ok | quota | badkey | slow | down
import { createServer } from "node:http";

export function createMock(state = { cf: "ok", groq: "ok", gemini: "ok" }) {
  const hits = { cf: 0, groq: 0, gemini: 0 };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const send = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
      if (req.url === "/state") { Object.assign(state, JSON.parse(body || "{}")); return send(200, { state, hits }); }
      const id = req.url.startsWith("/client/v4") ? "cf" : req.url.includes(":generateContent") ? "gemini" : "groq";
      hits[id]++;
      const mode = state[id];
      if (mode === "slow") return void setTimeout(() => send(200, {}), 5000).unref();
      if (mode === "down") return send(503, { error: { message: "unavailable" } });
      if (mode === "quota") {
        if (id === "cf") return send(429, { success: false, errors: [{ code: 3036, message: "daily free allocation used" }] });
        return send(429, { error: { message: "tokens per day limit" } });
      }
      if (mode === "badkey") {
        if (id === "gemini") return send(400, { error: { message: "API key not valid." } });
        return send(401, { success: false, errors: [{ code: 10000, message: "Authentication error" }] });
      }
      const text = `رد تجريبي من ${id}`;
      if (id === "cf") return send(200, { success: true, result: { choices: [{ message: { content: text } }] } });
      if (id === "groq") return send(200, { choices: [{ message: { content: text } }] });
      return send(200, { candidates: [{ content: { parts: [{ text }] } }] });
    });
  });
  return { server, state, hits };
}
