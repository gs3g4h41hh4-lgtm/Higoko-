# HIGOKO AI v0.3 — Multi-Provider AI

## الهدف
نسخة ويب يمكن فتحها من الهاتف بعد نشرها. لا تحتاج Python أو Ollama على هاتف المستخدم.

## ما الذي تغير؟
- واجهة الموقع أصبحت تستدعي `/api/chat` من نفس النطاق.
- تمت إضافة Cloudflare Pages Functions.
- تمت إضافة Workers AI binding باسم `AI`.
- وضعان أوليان: Chat وGame Studio.
- لا توجد مفاتيح API داخل الواجهة أو ملفات عامة.

## المزوّدون والتحويل التلقائي (جديد في v0.3)
الترتيب: **Cloudflare Workers AI ← Groq ← Google Gemini**. يكفي مزوّد واحد ليعمل الموقع، وغير المُعدّ يُتخطّى.

| الحالة | التصرّف |
|---|---|
| خطأ شبكة أو خادم مؤقت أو رد فارغ | إعادة محاولة واحدة، ثم التالي |
| حد طلبات مؤقت (429) | إعادة إن كان الانتظار 3 ثوانٍ أو أقل، وإلا التالي |
| انتهاء المهلة | التالي مباشرة |
| نفاد الحصة | التالي، مع تخطي المزوّد مؤقتاً |
| مفتاح خاطئ / نموذج موقوف | التالي، مع تخطيه 5 دقائق |
| رفض الطلب (حجم أو فلترة) | التالي |

كل مزوّد يُجرَّب مرة واحدة في الطلب، فلا توجد حلقة تحويل. ذاكرة التخطي مؤقتة وخاصة بكل نسخة تشغيل في Cloudflare، لذا قد يُعاد فحص مزوّد فاشل أحياناً.

## إضافة مفاتيح API وتغييرها
**لا تكتب أي مفتاح داخل ملفات المشروع ولا ترفعه إلى GitHub.**

مصادر المفاتيح:
- Groq: https://console.groq.com/keys (المتغير `GROQ_API_KEY`)
- Gemini: https://aistudio.google.com/apikey (المتغير `GEMINI_API_KEY`)
- Cloudflare داخل Pages لا يحتاج مفتاحاً؛ يكفي ربط `AI`.

### على Cloudflare (من الهاتف)
مشروع Pages ← Settings ← Variables and Secrets ← Add ← اختر النوع **Secret** ← اكتب الاسم والقيمة ← احفظ ثم **Redeploy**. لتغيير مفتاح عدّل القيمة وأعد النشر.

### على الحاسوب (Node 20 أو أحدث)
```bash
npm run set-key -- GROQ_API_KEY
npm run set-key -- GEMINI_API_KEY
# اختياري، لاستخدام Cloudflare خارج Pages:
npm run set-key -- CLOUDFLARE_ACCOUNT_ID
npm run set-key -- CLOUDFLARE_API_TOKEN
npm start          # ثم افتح http://127.0.0.1:8788
```
تُحفظ المفاتيح في `~/.higoko/keys.env` خارج المشروع، وتغييرها يسري فوراً دون إعادة تشغيل. متغيرات البيئة تتقدّم على الملف. لا يحتاج التشغيل إلى `npm install`.

## إعدادات اختيارية (متغيرات بيئة)
| المتغير | الافتراضي |
|---|---|
| `CLOUDFLARE_MODEL` | `@cf/google/gemma-4-26b-a4b-it` |
| `GROQ_MODEL` | `openai/gpt-oss-20b` |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `PROVIDER_TIMEOUT_MS` | `20000` |
| `TOTAL_TIMEOUT_MS` | `50000` |
| `MAX_RETRIES` | `1` |

النماذج تُوقَف مع الوقت؛ إن ظهر «النموذج غير متاح» غيّر المتغير دون تعديل الكود.

## سجل الطلبات
- أسفل كل رد ناجح: المزوّد الذي أجاب وما حدث قبله.
- في سجل الخادم: سطر JSON لكل محاولة (الوقت، رقم الطلب، المزوّد، النموذج، النتيجة، المدة) دون المفاتيح أو نص المحادثة. على Cloudflare تجده في Real-time Logs للمشروع.

## الاختبارات
`npm test` — تعمل بمزوّدين وهميين، دون مفاتيح ودون إنترنت.

## إضافة مزوّد جديد
أنشئ ملفاً في `functions/_lib/providers/` (لواجهة متوافقة مع OpenAI استخدم `openAiCompatible` كما في `groq.js`)، ثم أضفه إلى القائمة في `providers/index.js`. ولإضافة مفتاحه عبر `set-key` أضف اسمه إلى `NAMES` في `scripts/set-key.mjs`.

## النشر المجاني من الهاتف (مرة واحدة)

### 1) أنشئ حساب GitHub
افتح https://github.com/join وأنشئ مستودعاً جديداً باسم `higoko-ai`.
اجعله Public لتسهيل إعداد النشر، ولا ترفع أي أسرار أو كلمات مرور.

### 2) ارفع ملفات هذا المجلد إلى المستودع
من صفحة المستودع على GitHub:
- اختر Add file ثم Upload files.
- ارفع **محتويات** مجلد HIGOKO_v0.3، وليس ملف ZIP نفسه.
- تأكد أن `index.html` و`functions` و`wrangler.toml` في جذر المستودع، ومعها المجلد الفرعي `functions/_lib`.
- اضغط Commit changes.

يمكنك استخدام متصفح الهاتف بوضع سطح المكتب إذا لم تظهر خيارات رفع الملفات.

### 3) أنشئ مشروع Cloudflare Pages
- افتح https://dash.cloudflare.com/
- أنشئ حساباً مجانياً.
- اذهب إلى Workers & Pages ثم Create application ثم Pages.
- اختر Import an existing Git repository.
- اربط GitHub واختر `higoko-ai`.
- إعدادات البناء:
  - Production branch: `main`
  - Build command: `exit 0`
  - Build output directory: `.`
- اضغط Save and Deploy.

### 4) فعّل الذكاء الاصطناعي
بعد إنشاء مشروع Pages:
- افتح المشروع في Cloudflare.
- Settings ثم Functions ثم Bindings (قد يظهر المسار تحت Settings > Bindings حسب الواجهة).
- Add binding ثم Workers AI.
- Variable name: `AI`
- احفظ التغيير ثم أعد نشر المشروع (Redeploy).

الملف `wrangler.toml` يعرّف الربط أيضاً، لكن اتبع لوحة Cloudflare وتأكد أن binding ظاهر باسم `AI`.

### 5) افتح الموقع
افتح رابط `*.pages.dev` الذي أعطاك إياه Cloudflare.
افتح الموقع، وتأكد أن الحالة تظهر متصل. جرّب إرسال رسالة قصيرة بالعربية.

## حدود المجانية
لا توجد حصة غير محدودة لدى أي مزوّد:
- Cloudflare Workers AI: 10,000 Neurons يومياً على الخطة المجانية، وتتجدد 00:00 UTC.
- Groq وGemini: حدود بالدقيقة وباليوم تختلف حسب النموذج والحساب وتتغير؛ راجع لوحة كل منهما. قد لا تتوفر خطة Gemini المجانية في بعض الدول.
- راجع شروط الخصوصية لكل مزوّد: رسائلك تُرسل إلى المزوّد الذي يجيب.

راجع:
- https://developers.cloudflare.com/workers-ai/platform/pricing/
- https://developers.cloudflare.com/pages/functions/bindings/
- https://developers.cloudflare.com/pages/get-started/git-integration/

## حدود v0.3
- النماذج المستخدمة خدمات مستضافة لدى المزوّدين وليست نموذج HIGOKO مدرّباً من الصفر.
- لا توجد حسابات أو سجل محادثات سحابي بعد.
- لا يوجد حتى الآن مولّد ألعاب آلي ينتج ملفات مشروع كاملة؛ Game Studio حالياً وضع تخطيط وتصميم عبر المحادثة.
- لا تضع معلومات حساسة في المحادثات. هذه نسخة تجريبية وليست خدمة إنتاجية عامة.
- رابط الموقع العام يستهلك حصصك؛ من يعرفه يستطيع استخدامه (لا يوجد تسجيل دخول أو تحديد معدل).
- لا تشارك حساب Cloudflare أو GitHub أو رموز الدخول مع أي شخص.

## بنية المشروع
- `index.html`, `style.css`, `app.js`: واجهة المستخدم.
- `functions/api/chat.js`: نقطة اتصال الذكاء الاصطناعي.
- `functions/api/health.js`: فحص جاهزية الخادم وحالة المزوّدين.
- `functions/_lib/router.js`: منطق التحويل وإعادة المحاولة.
- `functions/_lib/providers/`: ملف لكل مزوّد.
- `scripts/`: الخادم المحلي وإدارة المفاتيح.
- `tests/`: الاختبارات الآلية.
- `wrangler.toml`: إعداد ربط Workers AI.
