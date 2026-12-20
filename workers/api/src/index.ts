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

    // Published portfolio URLs are rendered directly by the Worker.
    // This avoids SPA fallback routing the public URL back to the homepage.
    if ((req.method === "GET" || req.method === "HEAD") && path !== "/" && !path.startsWith("/assets/") && !path.includes(".")) {
      const slug = path.slice(1);
      if (!/^[a-z0-9-]{1,48}$/.test(slug)) return new Response("Not found", { status: 404 });
      try {
        const row = await env.DB.prepare("SELECT slug,name,content,updated_at FROM portfolios WHERE slug=? AND published=1")
          .bind(slug).first<{ slug: string; name: string; content: string; updated_at: string }>();
        if (!row) return new Response("<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>Portfolio unavailable | Folio</title></head><body style=\"font:16px Arial;padding:10vh 8vw;color:#172638\"><h1>Portfolio unavailable</h1><p>This portfolio link could not be found.</p><a href=\"/\">Visit Folio</a></body></html>", { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
        const data = JSON.parse(row.content) as {
          name?: string; headline?: string; summary?: string; email?: string; phone?: string; linkedin?: string;
          template?: string; skills?: string[]; experience?: { role?: string; company?: string; dates?: string; description?: string }[];
          projects?: { name?: string; description?: string }[]; education?: string[];
        };
        const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", "\"":"&quot;", "'":"&#39;" }[c]!));
        const list = (items: unknown, render: (item: any, i: number) => string) => Array.isArray(items) ? items.map(render).join("") : "";
        const title = esc(data.name || row.name);
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="${esc(data.headline || "Professional portfolio")}"><title>${title} — Folio Portfolio</title><style>
          *{box-sizing:border-box}body{margin:0;background:#f5f4ef;color:#eaf2f0;font:16px/1.7 Inter,Arial,sans-serif}.wrap{max-width:1080px;margin:28px auto;padding:0 22px}.brand{display:flex;justify-content:space-between;align-items:center;color:#66746e;border-bottom:1px solid #dddcd5;padding:12px 0 20px;margin-bottom:28px;font:11px monospace;letter-spacing:1.5px}.brand b{font:700 20px Arial;color:#172638;letter-spacing:-1px}.sheet{background:#14263a;border-radius:24px;padding:clamp(28px,6vw,76px);box-shadow:0 14px 38px #10203018;overflow:hidden}.kicker{color:#a5c76a;font:12px monospace;letter-spacing:2px;text-transform:uppercase}.intro{padding:40px 0 48px;border-bottom:1px solid #ffffff35}.intro h1{font-size:clamp(38px,8vw,76px);line-height:1.04;letter-spacing:-.05em;margin:18px 0;overflow-wrap:anywhere}.intro h2{font-size:clamp(18px,3vw,27px);font-weight:500;color:#b9d4cb;line-height:1.35;overflow-wrap:anywhere}.intro p{max-width:760px;color:#d5dfdf;white-space:pre-line}.contact{color:#a5c76a;overflow-wrap:anywhere}.section{padding:34px 0;border-bottom:1px solid #ffffff30}.section h2{font:12px monospace;letter-spacing:2px;color:#a5c76a;text-transform:uppercase;margin:0 0 22px}.item{border:1px solid #ffffff35;padding:22px;margin:12px 0;overflow-wrap:anywhere}.item h3{font-size:20px;line-height:1.35;margin:0 0 8px}.muted{color:#b9c6c8;font-size:14px}.chips{display:flex;flex-wrap:wrap;gap:10px}.chip{border:1px solid #ffffff45;border-radius:99px;padding:7px 13px;font-size:13px}.foot{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-top:30px;color:#a5c76a;font-size:12px;text-transform:uppercase}.sitefoot{color:#7d8982;font:10px monospace;letter-spacing:1.5px;padding:22px 0}@media(max-width:600px){.wrap{padding:0 12px;margin:10px auto}.sheet{padding:24px 18px;border-radius:16px}.intro{padding:28px 0}.item{padding:16px}.brand{font-size:9px}}
        </style></head><body><main class="wrap"><header class="brand"><b>folio <small style="font:10px Arial;color:#7b877f">by GomoGie</small></b><span>PROFESSIONAL PORTFOLIO</span></header><article class="sheet"><section class="intro"><div class="kicker">Profile & Career</div><h1>${title}</h1><h2>${esc(data.headline || "Professional Portfolio")}</h2><p>${esc(data.summary || "")}</p><div class="contact">${[data.email,data.phone,data.linkedin].filter(Boolean).map(esc).join("　/　")}</div></section>
        ${Array.isArray(data.experience)&&data.experience.length?`<section class="section"><h2>Experience</h2>${list(data.experience,(x)=>`<div class="item"><h3>${esc(x.role || x.company)}</h3><div class="muted">${esc(x.company)} · ${esc(x.dates)}</div><p>${esc(x.description)}</p></div>`)}</section>`:""}
        ${Array.isArray(data.skills)&&data.skills.length?`<section class="section"><h2>Expertise</h2><div class="chips">${list(data.skills,x=>`<span class="chip">${esc(x)}</span>`)}</div></section>`:""}
        ${Array.isArray(data.projects)&&data.projects.length?`<section class="section"><h2>Selected Work</h2>${list(data.projects,x=>`<div class="item"><h3>${esc(x.name)}</h3><p>${esc(x.description)}</p></div>`)}</section>`:""}
        ${Array.isArray(data.education)&&data.education.length?`<section class="section"><h2>Education & Credentials</h2>${list(data.education,x=>`<div class="item">${esc(x)}</div>`)}</section>`:""}
        <footer class="foot"><b>${title}</b><span>Professional Portfolio</span></footer></article><footer class="sitefoot">FOLIO BY GOMOGIE · MAKE YOUR NEXT MOVE MEMORABLE.</footer></main></body></html>`;
        return new Response(req.method === "HEAD" ? null : html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
      } catch {
        return new Response("Unable to load portfolio", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
      }
    }

    // Serve the built app shell for the domain root and static assets.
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
