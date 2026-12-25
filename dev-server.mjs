// خادم محلي بلا أي مكتبات: نفس الواجهة ونفس دوال /api المستخدمة في Cloudflare.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { onRequestPost as chat } from "../functions/api/chat.js";
import { onRequestGet as health } from "../functions/api/health.js";
import { readKeys, keysPath } from "./keys.mjs";

const ROOT = new URL("../", import.meta.url);
// قائمة مسموحة فقط: لا يُقدَّم أي ملف آخر من المجلد.
const STATIC = {
  "/": ["index.html", "text/html"],
  "/index.html": ["index.html", "text/html"],
  "/app.js": ["app.js", "text/javascript"],
  "/style.css": ["style.css", "text/css"]
};
const MAX_BODY = 200_000;

export function createHigokoServer({ loadEnv = () => ({ ...readKeys(), ...process.env }) } = {}) {
  return createServer(async (req, res) => {
    const send = (status, type, body) => {
      res.writeHead(status, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store" });
      res.end(body);
    };
    const json = (status, data) => send(status, "application/json", JSON.stringify(data));
    try {
      const path = new URL(req.url, "http://local").pathname;
      if (path === "/api/health" && req.method === "GET") {
        const out = await health({ env: loadEnv() });
        return send(out.status, "application/json", await out.text());
      }
      if (path === "/api/chat" && req.method === "POST") {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_BODY) return json(413, { error: "الطلب كبير جداً." });
          chunks.push(chunk);
        }
        const request = new Request("http://local/api/chat", { method: "POST", body: Buffer.concat(chunks) });
        const out = await chat({ request, env: loadEnv() });
        return send(out.status, "application/json", await out.text());
      }
      const file = STATIC[path];
      if (file && req.method === "GET") return send(200, file[1], await readFile(new URL(file[0], ROOT)));
      return json(404, { error: "غير موجود" });
    } catch (err) {
      console.error("server error:", err.name);
      return json(500, { error: "خطأ داخلي في خادم HIGOKO المحلي." });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8788;
  // محلي فقط افتراضياً. للفتح من الهاتف على نفس الشبكة: HOST=0.0.0.0
  const host = process.env.HOST || "127.0.0.1";
  createHigokoServer().listen(port, host, () => {
    console.log(`HIGOKO v0.3: http://${host}:${port}\nملف المفاتيح: ${keysPath()}`);
  });
}
