export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  PUBLIC_BASE_URL: string;
}
const cors = { "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Methods":"GET,POST,OPTIONS", "Access-Control-Allow-Headers":"Content-Type,Authorization" };
const json = (data: unknown, status=200) => new Response(JSON.stringify(data), {status,headers:{...cors,"Content-Type":"application/json"}});
const slugify=(s:string)=>s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48);
export default {
 async fetch(req:Request,env:Env):Promise<Response>{
  if(req.method==="OPTIONS") return new Response(null,{headers:cors});
  const url=new URL(req.url), path=url.pathname;
  if(path==="/api/health") return json({ok:true,service:"folio-api"});
  if(path==="/api/portfolio" && req.method==="POST"){
   const body=await req.json() as {slug?:string;name?:string;content?:unknown};
   const slug=slugify(body.slug||body.name||"");
   if(!slug||!body.content) return json({error:"A portfolio name and content are required."},400);
   const id=crypto.randomUUID();
   try {
    await env.DB.prepare("INSERT INTO portfolios (id, slug, name, content, published, created_at, updated_at) VALUES (?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)").bind(id,slug,body.name||slug,JSON.stringify(body.content)).run();
    return json({id,slug,url:env.PUBLIC_BASE_URL+"/"+slug,published:true},201);
   } catch { return json({error:"That portfolio address is already in use."},409); }
  }
  const portfolioPrefix="/api/portfolio/";
  if(path.startsWith(portfolioPrefix)&&req.method==="GET"){
   const slug=path.slice(portfolioPrefix.length);
   if(!/^[a-z0-9-]{1,48}$/.test(slug)) return json({error:"Portfolio not found."},404);
   const row=await env.DB.prepare("SELECT slug,name,content,updated_at FROM portfolios WHERE slug=? AND published=1").bind(slug).first<{slug:string;name:string;content:string;updated_at:string}>();
   if(!row) return json({error:"Portfolio not found."},404);
   return json({...row,content:JSON.parse(row.content)});
  }
  if(path.startsWith("/api/")) return json({error:"Not found"},404);
  return env.ASSETS.fetch(req);
 }
};