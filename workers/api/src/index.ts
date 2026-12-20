export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  PUBLIC_BASE_URL: string;
}
const allowedOrigin = "https://folio.hellogomogie.com";
const corsHeaders = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin === allowedOrigin ? allowedOrigin : "null",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Vary": "Origin",
});
const json = (data: unknown, status = 200, origin: string | null = null) =>
  new Response(JSON.stringify(data), { status, headers: { ...corsHeaders(origin), "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" } });
const slugify = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const origin = req.headers.get("Origin");
    const cors = corsHeaders(origin);
    if (req.method === "OPTIONS") {
      if (origin && origin !== allowedOrigin) return new Response(null, { status: 403 });
      return new Response(null, { headers: cors });
    }
    const url = new URL(req.url), path = url.pathname;
    if (path === "/api/health" && req.method === "GET") return json({ ok: true, service: "folio-api" }, 200, origin);
    if (path === "/api/portfolio" && req.method === "POST") {
      if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, origin);
      const declaredLength = Number(req.headers.get("Content-Length") || 0);
      if (declaredLength > 1_000_000) return json({ error: "Portfolio content exceeds the 1 MB limit." }, 413, origin);
      let body: { slug?: string; name?: string; content?: unknown };
      try { body = await req.json() as typeof body; } catch { return json({ error: "Invalid JSON request." }, 400, origin); }
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
      const slug = slugify(typeof body.slug === "string" ? body.slug : name);
      if (!name || !slug || !body.content || typeof body.content !== "object" || Array.isArray(body.content)) {
        return json({ error: "A valid portfolio name and content are required." }, 400, origin);
      }
      const contentText = JSON.stringify(body.content);
      if (new TextEncoder().encode(contentText).length > 1_000_000) return json({ error: "Portfolio content exceeds the 1 MB limit." }, 413, origin);
      try {
        const id = crypto.randomUUID();
        await env.DB.prepare("INSERT INTO portfolios (id, slug, name, content, published, created_at, updated_at) VALUES (?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)")
          .bind(id, slug, name, contentText).run();
        return json({ id, slug, url: env.PUBLIC_BASE_URL + "/" + slug, published: true }, 201, origin);
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (/unique|constraint/i.test(message)) return json({ error: "That portfolio address is already in use." }, 409, origin);
        return json({ error: "Unable to save this portfolio right now." }, 500, origin);
      }
    }
    const prefix = "/api/portfolio/";
    if (path.startsWith(prefix) && req.method === "GET") {
      const slug = path.slice(prefix.length);
      if (!/^[a-z0-9-]{1,48}$/.test(slug)) return json({ error: "Portfolio not found." }, 404, origin);
      try {
        const row = await env.DB.prepare("SELECT slug,name,content,updated_at FROM portfolios WHERE slug=? AND published=1")
          .bind(slug).first<{ slug: string; name: string; content: string; updated_at: string }>();
        if (!row) return json({ error: "Portfolio not found." }, 404, origin);
        return json({ ...row, content: JSON.parse(row.content) }, 200, origin);
      } catch {
        return json({ error: "Unable to load this portfolio right now." }, 500, origin);
      }
    }
    if (path.startsWith("/api/")) return json({ error: "Not found" }, 404, origin);

    // Serve the built app shell for the domain root and client-side portfolio routes.
    // run_worker_first sends requests through this Worker before static asset handling.
    if (req.method === "GET" || req.method === "HEAD") {
      const assetResponse = await env.ASSETS.fetch(req);
      if (assetResponse.status !== 404) return assetResponse;
      const appShellUrl = new URL("/index.html", req.url);
      return env.ASSETS.fetch(new Request(appShellUrl, req));
    }
    return env.ASSETS.fetch(req);
  }
};
