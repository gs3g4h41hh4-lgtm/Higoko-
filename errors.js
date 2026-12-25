// تصنيف أخطاء المزوّدين. كل مزوّد يحوّل أخطاءه إلى أحد هذه الأنواع.
export const ErrorType = Object.freeze({
  NETWORK: "network",           // تعذّر الوصول إلى المزوّد
  TIMEOUT: "timeout",           // استجابة بطيئة
  AUTH: "auth",                 // مفتاح غير صحيح أو بلا صلاحية
  QUOTA: "quota",               // نفدت الحصة (يومية/شهرية)
  RATE_LIMIT: "rate_limit",     // حد مؤقت للطلبات في الدقيقة
  TRANSIENT: "transient",       // خطأ خادم مؤقت أو رد فارغ
  MODEL: "model_unavailable",   // النموذج موقوف أو غير موجود
  REQUEST: "request_rejected"   // المزوّد رفض الطلب (حجم/صيغة/فلترة)
});

export class ProviderError extends Error {
  constructor(type, detail = "", { status, retryAfterMs } = {}) {
    super(detail || type);
    this.name = "ProviderError";
    this.type = type;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export const ERROR_LABELS_AR = {
  network: "تعذّر الاتصال",
  timeout: "انتهت مهلة الاستجابة",
  auth: "مفتاح API غير صحيح أو بلا صلاحية",
  quota: "نفدت الحصة المجانية",
  rate_limit: "تجاوز حد الطلبات مؤقتاً",
  transient: "خطأ مؤقت لدى المزوّد",
  model_unavailable: "النموذج غير متاح",
  request_rejected: "رفض المزوّد الطلب",
  not_configured: "غير مُعدّ",
  cooldown: "متخطّى مؤقتاً بعد فشل سابق"
};

export function classifyHttp(status, text = "", retryAfterMs) {
  const opts = { status, retryAfterMs };
  const make = (type) => new ProviderError(type, text, opts);
  if (status === 401 || status === 403) return make(ErrorType.AUTH);
  if (status === 402) return make(ErrorType.QUOTA);
  if (status === 429) {
    const daily = /per[ _-]?day|\bdaily\b|\bTPD\b|\bRPD\b|PerDay|allocation/i.test(text);
    return make(daily ? ErrorType.QUOTA : ErrorType.RATE_LIMIT);
  }
  if (status === 404 || status === 410) return make(ErrorType.MODEL);
  if (status === 408 || status === 504) return make(ErrorType.TIMEOUT);
  if (status >= 500 || status === 498) return make(ErrorType.TRANSIENT);
  return make(ErrorType.REQUEST);
}
