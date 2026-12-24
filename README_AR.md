# HIGOKO AI v0.2 — Cloud Edition

## الهدف
نسخة ويب يمكن فتحها من الهاتف بعد نشرها. لا تحتاج Python أو Ollama على هاتف المستخدم.

## ما الذي تغير؟
- واجهة الموقع أصبحت تستدعي `/api/chat` من نفس النطاق.
- تمت إضافة Cloudflare Pages Functions.
- تمت إضافة Workers AI binding باسم `AI`.
- وضعان أوليان: Chat وGame Studio.
- لا توجد مفاتيح API داخل الواجهة أو ملفات عامة.

## النشر المجاني من الهاتف (مرة واحدة)

### 1) أنشئ حساب GitHub
افتح https://github.com/join وأنشئ مستودعاً جديداً باسم `higoko-ai`.
اجعله Public لتسهيل إعداد النشر، ولا ترفع أي أسرار أو كلمات مرور.

### 2) ارفع ملفات هذا المجلد إلى المستودع
من صفحة المستودع على GitHub:
- اختر Add file ثم Upload files.
- ارفع **محتويات** مجلد HIGOKO_v0.2، وليس ملف ZIP نفسه.
- تأكد أن `index.html` و`functions` و`wrangler.toml` في جذر المستودع.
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
Workers AI يوفر حالياً حصة مجانية قدرها 10,000 Neurons يومياً على خطة Workers Free. هذه حصة محدودة وليست استخداماً غير محدود؛ عند انتهائها تتوقف طلبات النموذج حتى إعادة ضبط الحصة. قد تختلف الحصة المستهلكة حسب النموذج وطول الإدخال والإجابة.
راجع:
- https://developers.cloudflare.com/workers-ai/platform/pricing/
- https://developers.cloudflare.com/pages/functions/bindings/
- https://developers.cloudflare.com/pages/get-started/git-integration/

## حدود v0.2
- النموذج المستخدم خدمة مستضافة من Cloudflare وليس نموذج HIGOKO مدرّباً من الصفر.
- لا توجد حسابات أو سجل محادثات سحابي بعد.
- لا يوجد حتى الآن مولّد ألعاب آلي ينتج ملفات مشروع كاملة؛ Game Studio حالياً وضع تخطيط وتصميم عبر المحادثة.
- لا تضع معلومات حساسة في المحادثات. هذه نسخة تجريبية وليست خدمة إنتاجية عامة.
- لا تشارك حساب Cloudflare أو GitHub أو رموز الدخول مع أي شخص.

## بنية المشروع
- `index.html`, `style.css`, `app.js`: واجهة المستخدم.
- `functions/api/chat.js`: نقطة اتصال الذكاء الاصطناعي.
- `functions/api/health.js`: فحص جاهزية الخادم.
- `wrangler.toml`: إعداد ربط Workers AI.
