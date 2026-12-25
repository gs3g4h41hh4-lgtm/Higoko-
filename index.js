// ترتيب المزوّدين. لإضافة مزوّد: أنشئ ملفه ثم أضفه إلى هذه القائمة.
import cloudflare from "./cloudflare.js";
import groq from "./groq.js";
import gemini from "./gemini.js";

export const PROVIDERS = [cloudflare, groq, gemini];
