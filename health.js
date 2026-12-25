import { providerStatus } from "../_lib/router.js";

// لا تُرجع أي مفاتيح: فقط هل المزوّد مُعدّ وحالته.
export async function onRequestGet({ env }) {
  const providers = providerStatus(env);
  const primary = providers.find((p) => p.configured && p.status === "ready") || providers.find((p) => p.configured);
  return Response.json({
    app: "HIGOKO",
    version: "0.3.0",
    status: "ok",
    aiReady: providers.some((p) => p.configured),
    model: (primary || providers[0]).model,
    providers
  });
}
