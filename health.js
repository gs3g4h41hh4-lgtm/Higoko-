export async function onRequestGet({ env }) {
  return Response.json({
    app: "HIGOKO",
    version: "0.2.0",
    status: "ok",
    aiReady: Boolean(env.AI),
    model: "@cf/meta/llama-3.1-8b-instruct"
  });
}
