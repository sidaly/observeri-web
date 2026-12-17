import { handleForm, type MailEnv } from "./forms";

interface Env extends MailEnv { ASSETS: { fetch(request: Request): Promise<Response> } }

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/api/contact" || path === "/api/demo-booking") return handleForm(request, env);
    // Never return the SPA HTML as a successful API response.
    if (path.startsWith("/api/")) return Response.json({ error: "API endpoint unavailable" }, { status: 503 });
    return env.ASSETS.fetch(request);
  },
};
