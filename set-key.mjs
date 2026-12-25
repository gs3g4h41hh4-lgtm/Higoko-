// الاستخدام: npm run set-key -- GROQ_API_KEY   (يطلب القيمة دون إظهارها)
import { writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import readline from "node:readline";
import { Writable } from "node:stream";
import { keysPath, readKeys } from "./keys.mjs";

const NAMES = ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "GROQ_API_KEY", "GEMINI_API_KEY"];
const name = process.argv[2];
if (!NAMES.includes(name)) {
  console.log(`الاستخدام: npm run set-key -- <الاسم>\nالأسماء: ${NAMES.join(", ")}\nلحذف مفتاح: اضغط Enter دون كتابة قيمة.`);
  process.exit(name ? 1 : 0);
}

let muted = false;
const output = new Writable({ write(chunk, _e, done) { if (!muted) process.stdout.write(chunk); done(); } });
const rl = readline.createInterface({ input: process.stdin, output, terminal: Boolean(process.stdin.isTTY) });
let answered = false;
rl.question(`ألصق قيمة ${name} (لن تظهر) ثم Enter: `, (value) => {
  answered = true;
  rl.close();
  const keys = readKeys();
  if (value.trim()) keys[name] = value.trim(); else delete keys[name];
  const file = keysPath();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Object.entries(keys).map(([k, v]) => `${k}=${v}`).join("\n") + "\n", { mode: 0o600 });
  try { chmodSync(file, 0o600); } catch { /* ويندوز */ }
  console.log(`\n${value.trim() ? "حُفظ" : "حُذف"} ${name} في ${file}`);
});
rl.on("close", () => { if (!answered) process.exit(1); });
muted = true;
