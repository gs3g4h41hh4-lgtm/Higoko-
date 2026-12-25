// ملف المفاتيح المحلي يقع خارج مجلد المشروع حتى لا يُرفع أو يُنشر بالخطأ.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const keysPath = () => process.env.HIGOKO_KEYS_FILE || join(homedir(), ".higoko", "keys.env");

export function readKeys() {
  let text = "";
  try { text = readFileSync(keysPath(), "utf8"); }
  catch (err) { if (err.code !== "ENOENT") throw err; }
  const keys = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[2]) keys[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return keys;
}
