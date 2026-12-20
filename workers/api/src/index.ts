import { adminHtml } from "./admin";

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  PUBLIC_BASE_URL: string;
  TOYYIBPAY_MODE?: string;
  TOYYIBPAY_SECRET_KEY?: string;
  TOYYIBPAY_CATEGORY_CODE?: string;
  TOYYIBPAY_SANDBOX_SECRET_KEY?: string;
  TOYYIBPAY_SANDBOX_CATEGORY_CODE?: string;
  TOYYIBPAY_LIVE_SECRET_KEY?: string;
  TOYYIBPAY_LIVE_CATEGORY_CODE?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  FACEBOOK_APP_ID?: string;
  FACEBOOK_APP_SECRET?: string;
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

const encoder = new TextEncoder();
const toHex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (value: string) => toHex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
const randomToken = (bytes = 32) => {
  const value = crypto.getRandomValues(new Uint8Array(bytes));
  return [...value].map(x => x.toString(16).padStart(2, "0")).join("");
};
const DEFAULT_PASSWORD_ITERATIONS = 210000;
// Cloudflare Workers' CPU budget is tighter than a long-lived server runtime.
// New password derivations use 100k iterations for reliable Worker execution;
// existing hashes retain their recorded iteration count and are never invalidated.
const NEW_PASSWORD_ITERATIONS = 100000;
async function passwordHash(password: string, salt: string, iterations = DEFAULT_PASSWORD_ITERATIONS) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(salt), iterations }, key, 256);
  return toHex(bits);
}
function cookieToken(req: Request) {
  const cookies = req.headers.get("Cookie") || "";
  const entry = cookies.split(";").map(x => x.trim()).find(x => x.startsWith("folio_session="));
  return entry ? decodeURIComponent(entry.slice("folio_session=".length)) : "";
}
async function currentAccount(req: Request, env: Env) {
  const token = cookieToken(req);
  if (!token) return null;
  const tokenHash = await sha256(token);
  return env.DB.prepare("SELECT a.id,a.full_name,a.email,a.phone FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at>CURRENT_TIMESTAMP")
    .bind(tokenHash).first<{id:string;full_name:string;email:string;phone:string}>();
}
function sessionResponse(data: unknown, token: string | null, status = 200, origin: string | null = null) {
  const headers = new Headers({ ...corsHeaders(origin), "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" });
  if (token) headers.append("Set-Cookie", "folio_session=" + encodeURIComponent(token) + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000");
  if (token === "") headers.append("Set-Cookie", "folio_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
  return new Response(JSON.stringify(data), { status, headers });
}
async function sendAccountEmail(env: Env, to: string, subject: string, html: string) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) throw new Error("Email delivery is not configured.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, html })
  });
  if (!response.ok) throw new Error("Email provider rejected the message.");
}
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, ch => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[ch] || ch));
async function allowEmailRequest(env: Env, req: Request, purpose: string, email: string) {
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  const keys = [await sha256(purpose+"|email|"+email), await sha256(purpose+"|ip|"+ip)];
  const checks = await Promise.all(keys.map(key => env.DB.prepare("SELECT COUNT(*) AS total FROM auth_rate_limits WHERE key_hash=? AND created_at>datetime('now','-1 hour')")
    .bind(key).first<{total:number}>()));
  if (checks.some(row => (row?.total || 0) >= 5)) return false;
  await env.DB.batch(keys.map(key => env.DB.prepare("INSERT INTO auth_rate_limits (id,key_hash) VALUES (?,?)").bind(crypto.randomUUID(),key)));
  await env.DB.prepare("DELETE FROM auth_rate_limits WHERE created_at<datetime('now','-2 days')").run();
  return true;
}
async function createAuthToken(env: Env, accountId: string, purpose: "verify_email" | "reset_password", ttlHours: number) {
  await env.DB.prepare("DELETE FROM auth_tokens WHERE account_id=? AND purpose=?").bind(accountId,purpose).run();
  const token = randomToken();
  await env.DB.prepare("INSERT INTO auth_tokens (id,account_id,purpose,token_hash,expires_at) VALUES (?,?,?,?,datetime('now',?))")
    .bind(crypto.randomUUID(),accountId,purpose,await sha256(token),"+"+ttlHours+" hours").run();
  return token;
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
const randomBase64url = (size=32) => base64url(crypto.getRandomValues(new Uint8Array(size)));
async function hmacHex(secret:string,value:string){
  const key=await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return toHex(await crypto.subtle.sign("HMAC",key,encoder.encode(value)));
}
function oauthRedirect(env:Env,provider:"google"|"facebook"){return env.PUBLIC_BASE_URL+"/api/auth/oauth/"+provider+"/callback";}
function oauthCookie(state:string){return "folio_oauth_state="+encodeURIComponent(state)+"; HttpOnly; Secure; SameSite=Lax; Path=/api/auth/oauth; Max-Age=600";}
async function oauthStart(req:Request,env:Env,provider:"google"|"facebook"){
  const clientId=provider==="google"?env.GOOGLE_CLIENT_ID:env.FACEBOOK_APP_ID;
  if(!clientId)return new Response("Sign-in provider is not configured.",{status:503});
  const state=randomBase64url(),nonce=randomBase64url(),verifier=randomBase64url(48);
  const challenge=base64url(new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(verifier))));
  await env.DB.prepare("INSERT INTO oauth_states (state_hash,provider,nonce,code_verifier,expires_at) VALUES (?,?,?,?,datetime('now','+10 minutes'))")
    .bind(await sha256(state),provider,nonce,verifier).run();
  const redirect=oauthRedirect(env,provider);
  const target=provider==="google"
    ? "https://accounts.google.com/o/oauth2/v2/auth?"+new URLSearchParams({client_id:clientId,redirect_uri:redirect,response_type:"code",scope:"openid email profile",state,nonce,code_challenge:challenge,code_challenge_method:"S256",prompt:"select_account"})
    : "https://www.facebook.com/v21.0/dialog/oauth?"+new URLSearchParams({client_id:clientId,redirect_uri:redirect,response_type:"code",scope:"email,public_profile",state});
  return new Response(null,{status:302,headers:{Location:target,"Set-Cookie":oauthCookie(state),"Cache-Control":"no-store"}});
}
async function oauthCallback(req:Request,env:Env,provider:"google"|"facebook"){
  const url=new URL(req.url),state=url.searchParams.get("state")||"",code=url.searchParams.get("code")||"";
  const cookie=(req.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("folio_oauth_state="));
  const cookieState=cookie?decodeURIComponent(cookie.slice("folio_oauth_state=".length)):"";
  const clear="folio_oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/api/auth/oauth; Max-Age=0";
  let stage="callback_parameters";
  const fail=(reason="Sign-in could not be completed.")=>{
    console.warn("[folio-oauth] callback_failed",JSON.stringify({provider,stage,reason}));
    return new Response(null,{status:302,headers:{Location:env.PUBLIC_BASE_URL+"/?oauth=failed&reason="+encodeURIComponent(reason),"Set-Cookie":clear,"Cache-Control":"no-store"}});
  };
  if(!state||!code||!cookieState||state!==cookieState)return fail();
  try{
    stage="state_lookup";
    const row=await env.DB.prepare("SELECT state_hash,nonce,code_verifier FROM oauth_states WHERE state_hash=? AND provider=? AND expires_at>CURRENT_TIMESTAMP")
      .bind(await sha256(state),provider).first<{state_hash:string;nonce:string;code_verifier:string}>();
    if(!row)return fail();
    stage="state_consume";
    await env.DB.prepare("DELETE FROM oauth_states WHERE state_hash=?").bind(row.state_hash).run();
    let email="",name="",subject="";
    if(provider==="google"){
      stage="google_configuration";
      if(!env.GOOGLE_CLIENT_ID||!env.GOOGLE_CLIENT_SECRET)return fail("Google sign-in is not configured.");
      stage="google_token_exchange";
      const tokenResponse=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code,client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,redirect_uri:oauthRedirect(env,provider),grant_type:"authorization_code",code_verifier:row.code_verifier})});
      if(!tokenResponse.ok){stage="google_token_exchange_http_"+tokenResponse.status;return fail();}
      stage="google_token_response";
      const tokens=await tokenResponse.json() as {id_token?:string};
      if(!tokens.id_token)return fail();
      stage="google_token_verification";
      const verifyResponse=await fetch("https://oauth2.googleapis.com/tokeninfo?id_token="+encodeURIComponent(tokens.id_token));
      if(!verifyResponse.ok){stage="google_token_verification_http_"+verifyResponse.status;return fail();}
      const claims=await verifyResponse.json() as {aud?:string;iss?:string;exp?:string;nonce?:string;sub?:string;email?:string;email_verified?:string;name?:string};
      if(claims.aud!==env.GOOGLE_CLIENT_ID||!["accounts.google.com","https://accounts.google.com"].includes(claims.iss||"")||Number(claims.exp||0)<=Date.now()/1000||claims.nonce!==row.nonce||claims.email_verified!=="true"||!claims.sub||!claims.email){stage="google_claim_validation";return fail();}
      subject=claims.sub;email=claims.email.toLowerCase();name=claims.name||email.split("@")[0];
    }else{
      stage="facebook_configuration";
      if(!env.FACEBOOK_APP_ID||!env.FACEBOOK_APP_SECRET)return fail("Facebook sign-in is not configured.");
      stage="facebook_token_exchange";
      const tokenResponse=await fetch("https://graph.facebook.com/v21.0/oauth/access_token?"+new URLSearchParams({client_id:env.FACEBOOK_APP_ID,client_secret:env.FACEBOOK_APP_SECRET,redirect_uri:oauthRedirect(env,provider),code}));
      if(!tokenResponse.ok){stage="facebook_token_exchange_http_"+tokenResponse.status;return fail();}
      stage="facebook_token_response";
      const tokenData=await tokenResponse.json() as {access_token?:string};
      if(!tokenData.access_token)return fail();
      stage="facebook_token_debug";
      const debugResponse=await fetch("https://graph.facebook.com/debug_token?"+new URLSearchParams({input_token:tokenData.access_token,access_token:env.FACEBOOK_APP_ID+"|"+env.FACEBOOK_APP_SECRET}));
      if(!debugResponse.ok){stage="facebook_token_debug_http_"+debugResponse.status;return fail();}
      const debug=await debugResponse.json() as {data?:{app_id?:string;is_valid?:boolean;user_id?:string}};
      if(debug.data?.app_id!==env.FACEBOOK_APP_ID||debug.data?.is_valid!==true){stage="facebook_token_debug_validation";return fail();}
      stage="facebook_profile";
      const proof=await hmacHex(env.FACEBOOK_APP_SECRET,tokenData.access_token);
      const profileResponse=await fetch("https://graph.facebook.com/me?"+new URLSearchParams({fields:"id,name,email",access_token:tokenData.access_token,appsecret_proof:proof}));
      if(!profileResponse.ok){stage="facebook_profile_http_"+profileResponse.status;return fail();}
      const profile=await profileResponse.json() as {id?:string;name?:string;email?:string};
      if(!profile.id||profile.id!==debug.data.user_id||!profile.email){stage="facebook_profile_validation";return fail("Facebook did not provide a verified email address. Use Google or email sign-in.");}
      subject=profile.id;email=profile.email.toLowerCase();name=profile.name||email.split("@")[0];
    }
    stage="identity_lookup";
    let identity=await env.DB.prepare("SELECT account_id FROM oauth_identities WHERE provider=? AND provider_subject=?").bind(provider,subject).first<{account_id:string}>();
    let accountId=identity?.account_id||"";
    if(!accountId){
      stage="account_lookup";
      const existing=await env.DB.prepare("SELECT id FROM accounts WHERE email=? COLLATE NOCASE").bind(email).first<{id:string}>();
      accountId=existing?.id||crypto.randomUUID();
      if(existing){
        stage="account_update";
        await env.DB.prepare("UPDATE accounts SET email_verified_at=COALESCE(email_verified_at,CURRENT_TIMESTAMP),updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(accountId).run();
      }else{
        stage="account_create";
        // OAuth-only accounts receive an intentionally unusable local-password credential.
        // This avoids running PBKDF2 for a password the member never created, while keeping
        // the existing NOT NULL password columns compatible with the accounts schema.
        // A later password-reset flow can replace this marker with a normal PBKDF2 hash.
        const salt=randomToken(16),unusablePasswordHash="oauth-disabled:"+randomToken(48);
        await env.DB.prepare("INSERT INTO accounts (id,full_name,email,phone,password_hash,password_salt,email_verified_at) VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP)")
          .bind(accountId,name.slice(0,100)||"Folio member",email,"",unusablePasswordHash,salt).run();
      }
      stage="identity_create";
      try{await env.DB.prepare("INSERT INTO oauth_identities (id,account_id,provider,provider_subject,email) VALUES (?,?,?,?,?)")
        .bind(crypto.randomUUID(),accountId,provider,subject,email).run();}
      catch{
        const raced=await env.DB.prepare("SELECT account_id FROM oauth_identities WHERE provider=? AND provider_subject=?").bind(provider,subject).first<{account_id:string}>();
        if(!raced)throw new Error("Unable to link sign-in identity.");
        accountId=raced.account_id;
      }
    }
    stage="session_create";
    const token=randomToken();
    await env.DB.prepare("INSERT INTO sessions (id,account_id,token_hash,expires_at) VALUES (?,?,?,datetime('now','+30 days'))")
      .bind(crypto.randomUUID(),accountId,await sha256(token)).run();
    stage="session_response";
    const headers=new Headers({Location:env.PUBLIC_BASE_URL+"/?oauth=success","Set-Cookie":"folio_session="+encodeURIComponent(token)+"; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000","Cache-Control":"no-store"});
    headers.append("Set-Cookie",clear);
    return new Response(null,{status:302,headers});
  }catch(error){
    const errorName=error instanceof Error?error.name:"UnknownError";
    console.error("[folio-oauth] callback_exception",JSON.stringify({provider,stage,errorName}));
    return fail();
  }
}

function md5Hex(input: string) {
  const bytes = [...encoder.encode(input)], bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i=0;i<8;i++) bytes.push(Math.floor(bitLength / Math.pow(256,i)) & 255);
  const shifts = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  const k = Array.from({length:64},(_,i)=>Math.floor(Math.abs(Math.sin(i+1))*4294967296)>>>0);
  let a0=0x67452301|0,b0=0xefcdab89|0,c0=0x98badcfe|0,d0=0x10325476|0;
  const rot=(x:number,n:number)=>(x<<n)|(x>>>(32-n));
  for(let offset=0;offset<bytes.length;offset+=64){
    const words=new Array<number>(16);
    for(let i=0;i<16;i++){const p=offset+i*4;words[i]=(bytes[p]|(bytes[p+1]<<8)|(bytes[p+2]<<16)|(bytes[p+3]<<24))|0;}
    let a=a0,b=b0,c=c0,d=d0;
    for(let i=0;i<64;i++){
      let f:number,g:number;
      if(i<16){f=(b&c)|(~b&d);g=i;}
      else if(i<32){f=(d&b)|(~d&c);g=(5*i+1)%16;}
      else if(i<48){f=b^c^d;g=(3*i+5)%16;}
      else{f=c^(b|~d);g=(7*i)%16;}
      const next=d;d=c;c=b;b=(b+rot((a+f+k[i]+words[g])|0,shifts[i]))|0;a=next;
    }
    a0=(a0+a)|0;b0=(b0+b)|0;c0=(c0+c)|0;d0=(d0+d)|0;
  }
  return [a0,b0,c0,d0].map(n=>[0,8,16,24].map(s=>((n>>>s)&255).toString(16).padStart(2,"0")).join("")).join("");
}
function transactionMatchesFolioPayment(transaction: {
  billpaymentStatus?: string; status?: string; status_id?: string;
  billpaymentAmount?: string | number; amount?: string | number;
  transactionCharge?: string | number; chargeOn?: string;
  billExternalReferenceNo?: string; order_id?: string; orderId?: string; externalReferenceNo?: string;
}, orderId: string, expectedAmountSen: number) {
  const status = String(transaction.billpaymentStatus ?? transaction.status ?? transaction.status_id ?? "");
  if (!(status === "1" || ["success", "successful"].includes(status.toLowerCase()))) return false;
  const rawAmount = Number(transaction.billpaymentAmount ?? transaction.amount ?? NaN);
  if (!Number.isFinite(rawAmount)) return false;
  // ToyyibPay normally returns RM (e.g. 9.90); tolerate integer sen values
  // as well, matching the established ILMU365 integration.
  const grossAmountSen = Number.isInteger(rawAmount) && rawAmount >= 100
    ? rawAmount
    : Math.round(rawAmount * 100);
  let amountMatches = grossAmountSen === expectedAmountSen;
  const fee = Number(transaction.transactionCharge ?? NaN);
  const chargeOn = String(transaction.chargeOn ?? "").trim().toLowerCase();
  if (!amountMatches && Number.isFinite(fee) && fee >= 0 && chargeOn === "amount") {
    amountMatches = grossAmountSen - Math.round(fee * 100) === expectedAmountSen;
  }
  if (!amountMatches) return false;
  const externalReference = String(transaction.billExternalReferenceNo ?? transaction.order_id ?? transaction.orderId ?? transaction.externalReferenceNo ?? "");
  return !externalReference || externalReference === orderId;
}
async function verifyToyyibPayPayment(env: Env, gateway: Awaited<ReturnType<typeof toyyibPayConfig>>, billCode: string, orderId: string, expectedAmountSen = 990) {
  // Match ILMU365: request the complete transaction list and validate status,
  // amount, optional FPX fee, and external reference locally. A provider-side
  // status filter can hide useful Sandbox diagnostics on some bill records.
  const verifyForm = new URLSearchParams({ userSecretKey: gateway.secretKey, billCode });
  const response = await fetch(gateway.baseUrl + "/index.php/api/getBillTransactions", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: verifyForm
  });
  if (!response.ok) throw new Error("ToyyibPay verification is temporarily unavailable.");
  const raw = await response.text();
  let transactions: Array<{
    billpaymentStatus?: string; status?: string; status_id?: string;
    billpaymentAmount?: string | number; amount?: string | number;
    transactionCharge?: string | number; chargeOn?: string;
    billExternalReferenceNo?: string; order_id?: string; orderId?: string; externalReferenceNo?: string;
  }> = [];
  try { transactions = JSON.parse(raw); } catch { throw new Error("ToyyibPay returned an unreadable transaction response."); }
  return Array.isArray(transactions) && transactions.some(t => transactionMatchesFolioPayment(t, orderId, expectedAmountSen));
}
function paymentGatewayCandidates(env: Env, storedMode?: string) {
  if (storedMode === "sandbox" || storedMode === "live") return [resolveToyyibPayConfig(env, storedMode)];
  return [resolveToyyibPayConfig(env, "live"), resolveToyyibPayConfig(env, "sandbox")];
}
async function verifyPaymentForStoredMode(env: Env, storedMode: string | null | undefined, billCode: string, orderId: string) {
  for (const gateway of paymentGatewayCandidates(env, storedMode || undefined)) {
    if (!gateway.secretKey) continue;
    try { if (await verifyToyyibPayPayment(env, gateway, billCode, orderId)) return gateway; }
    catch { /* Continue to the alternate configured gateway for legacy orders. */ }
  }
  return null;
}
async function activateVerifiedPayment(env: Env, paymentId: string, refno: string) {
  // D1 batch is atomic: payment settlement, subscription activation and the
  // one-time activation marker either all commit or all roll back.
  await env.DB.batch([
    env.DB.prepare("UPDATE payments SET status='paid',transaction_ref=?,paid_at=COALESCE(paid_at,CURRENT_TIMESTAMP),updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('pending','failed')")
      .bind(refno, paymentId),
    env.DB.prepare("INSERT INTO subscriptions (account_id,status,starts_at,expires_at,updated_at) SELECT account_id,'active',CURRENT_TIMESTAMP,datetime('now','+30 days'),CURRENT_TIMESTAMP FROM payments WHERE id=? AND status='paid' AND subscription_activated_at IS NULL ON CONFLICT(account_id) DO UPDATE SET status='active',starts_at=CASE WHEN subscriptions.expires_at>CURRENT_TIMESTAMP THEN subscriptions.starts_at ELSE CURRENT_TIMESTAMP END,expires_at=datetime(CASE WHEN subscriptions.expires_at>CURRENT_TIMESTAMP THEN subscriptions.expires_at ELSE CURRENT_TIMESTAMP END,'+30 days'),updated_at=CURRENT_TIMESTAMP")
      .bind(paymentId),
    env.DB.prepare("UPDATE payments SET subscription_activated_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='paid' AND subscription_activated_at IS NULL")
      .bind(paymentId)
  ]);
}
function callbackHash(secret: string, status: string, orderId: string, refno: string) {
  return md5Hex(secret + status + orderId + refno + "ok");
}
function normalizeToyyibPayMode(value: string | undefined) {
  const mode = String(value || "").trim().toLowerCase();
  if (mode === "sandbox") return "sandbox";
  if (mode === "live" || mode === "production") return "live";
  return "";
}
function resolveToyyibPayConfig(env: Env, mode: "sandbox" | "live") {
  const sandbox = mode === "sandbox";
  const prefixedSecret = sandbox ? env.TOYYIBPAY_SANDBOX_SECRET_KEY : env.TOYYIBPAY_LIVE_SECRET_KEY;
  const prefixedCategory = sandbox ? env.TOYYIBPAY_SANDBOX_CATEGORY_CODE : env.TOYYIBPAY_LIVE_CATEGORY_CODE;
  // Match Ilmu365's backwards-compatible generic secret support, but only
  // when TOYYIBPAY_MODE explicitly identifies the same environment.
  // Legacy Ilmu365-style generic secrets belong to the explicitly configured
  // mode; when no mode variable exists, preserve the platform's Sandbox default.
  // Never reuse one generic credential pair for both Sandbox and Live.
  const legacyMode = normalizeToyyibPayMode(env.TOYYIBPAY_MODE) || "sandbox";
  const allowLegacy = legacyMode === mode;
  const secretKey = String(prefixedSecret || (allowLegacy ? env.TOYYIBPAY_SECRET_KEY : "") || "").trim();
  const categoryCode = String(prefixedCategory || (allowLegacy ? env.TOYYIBPAY_CATEGORY_CODE : "") || "").trim();
  const baseUrl = sandbox ? "https://dev.toyyibpay.com" : "https://toyyibpay.com";
  return { mode, secretKey, categoryCode, baseUrl };
}
async function toyyibPayConfig(env: Env) {
  const saved = await env.DB.prepare("SELECT setting_value FROM admin_settings WHERE setting_key=?").bind("toyyibpay_mode").first<{setting_value:string}>().catch(()=>null);
  const mode = normalizeToyyibPayMode(saved?.setting_value || env.TOYYIBPAY_MODE || "sandbox");
  if (!mode) throw new Error("Invalid ToyyibPay mode.");
  return resolveToyyibPayConfig(env, mode);
}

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
    if (path === "/admin" || path === "/admin/") {
      return new Response(adminHtml, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
    }
    if (path.startsWith("/api/admin/")) {
      const actor = await currentAccount(req, env);
      if (!actor || actor.email.toLowerCase() !== "folio@hellogomogie.com") return json({ error: "Not authorised for Folio administration." }, 403, origin);
      const audit = async (action:string, resource:string, details:unknown={}) => env.DB.prepare("INSERT INTO admin_audit (id,actor_email,action,resource_type,details_json) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(),actor.email,action,resource,JSON.stringify(details)).run();
      if (path === "/api/admin/overview" && req.method === "GET") {
        const [accounts,portfolios,subs,payments,mode] = await Promise.all([
          env.DB.prepare("SELECT COUNT(*) AS n FROM accounts").first<{n:number}>(),
          env.DB.prepare("SELECT COUNT(*) AS n FROM portfolios WHERE published=1").first<{n:number}>(),
          env.DB.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE status='active' AND expires_at>CURRENT_TIMESTAMP").first<{n:number}>(),
          env.DB.prepare("SELECT COALESCE(SUM(amount_sen),0) AS n FROM payments WHERE status='paid'").first<{n:number}>(),
          toyyibPayConfig(env)
        ]);
        return json({accounts:accounts?.n||0,portfolios:portfolios?.n||0,activeSubscriptions:subs?.n||0,revenueSen:payments?.n||0,paymentMode:mode.mode},200,origin);
      }
      if (path === "/api/admin/payment-mode" && req.method === "GET") {
        const config=await toyyibPayConfig(env);
        const sandbox=resolveToyyibPayConfig(env,"sandbox");
        const live=resolveToyyibPayConfig(env,"live");
        return json({
          mode:config.mode,
          baseUrl:config.baseUrl,
          sandboxConfigured:Boolean(sandbox.secretKey&&sandbox.categoryCode),
          sandboxSecretConfigured:Boolean(sandbox.secretKey),
          sandboxCategoryConfigured:Boolean(sandbox.categoryCode),
          liveConfigured:Boolean(live.secretKey&&live.categoryCode),
          liveSecretConfigured:Boolean(live.secretKey),
          liveCategoryConfigured:Boolean(live.categoryCode)
        },200,origin);
      }
      if (path === "/api/admin/payment-mode" && req.method === "PUT") {
        let body:{mode?:string};try{body=await req.json() as typeof body;}catch{return json({error:"Invalid request."},400,origin);}
        const mode=String(body.mode||"").toLowerCase();
        if(mode!=="sandbox"&&mode!=="live")return json({error:"Choose Sandbox or Live."},400,origin);
        const selected=resolveToyyibPayConfig(env,mode);
        if(!selected.secretKey||!selected.categoryCode)return json({error:"The selected environment is missing its Cloudflare Worker secret or category code."},409,origin);
        const pending=await env.DB.prepare("SELECT COUNT(*) AS total FROM payments WHERE status='pending'").first<{total:number}>();
        if((pending?.total||0)>0)return json({error:"Cannot change payment environment while there are pending transactions. Wait for them to complete or fail, then try again."},409,origin);
        const previous=await toyyibPayConfig(env);
        await env.DB.prepare("INSERT INTO admin_settings (setting_key,setting_value,updated_by,updated_at) VALUES ('toyyibpay_mode',?,?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").bind(mode,actor.email).run();
        await audit("payment.mode.changed","payment_gateway",{from:previous.mode,to:mode});
        return json({ok:true,mode},200,origin);
      }
      if (path === "/api/admin/users" && req.method === "GET") {
        const r=await env.DB.prepare("SELECT full_name AS name,email,created_at AS createdAt FROM accounts ORDER BY created_at DESC LIMIT 200").all();
        return json({items:r.results||[]},200,origin);
      }
      if (path === "/api/admin/portfolios" && req.method === "GET") {
        const r=await env.DB.prepare("SELECT p.name,p.slug,a.email AS owner,p.updated_at AS updatedAt FROM portfolios p LEFT JOIN accounts a ON a.id=p.account_id WHERE p.published=1 ORDER BY p.updated_at DESC LIMIT 200").all();
        return json({items:r.results||[]},200,origin);
      }
      if (path === "/api/admin/subscriptions" && req.method === "GET") {
        const r=await env.DB.prepare("SELECT a.email,s.status,s.expires_at AS expiresAt FROM subscriptions s JOIN accounts a ON a.id=s.account_id ORDER BY s.updated_at DESC LIMIT 200").all();
        return json({items:r.results||[]},200,origin);
      }
      if (path === "/api/admin/payments" && req.method === "GET") {
        const r=await env.DB.prepare("SELECT p.order_id AS orderId,a.email,p.amount_sen AS amountSen,p.status,p.paid_at AS paidAt FROM payments p JOIN accounts a ON a.id=p.account_id ORDER BY p.created_at DESC LIMIT 200").all();
        return json({items:r.results||[]},200,origin);
      }
      if (path === "/api/admin/audit" && req.method === "GET") {
        const r=await env.DB.prepare("SELECT created_at AS createdAt,actor_email AS actor,action,resource_type AS resource FROM admin_audit ORDER BY created_at DESC LIMIT 200").all();
        return json({items:r.results||[]},200,origin);
      }
      return json({error:"Admin endpoint not found."},404,origin);
    }


    const oauthMatch=path.match(/^\/api\/auth\/oauth\/(google|facebook)(?:\/callback)?$/);
    if(oauthMatch&&req.method==="GET"){
      const provider=oauthMatch[1] as "google"|"facebook";
      return path.endsWith("/callback")?oauthCallback(req,env,provider):oauthStart(req,env,provider);
    }
    if (path === "/api/auth/register" && req.method === "POST") {
      if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, origin);
      let body: { fullName?: string; email?: string; phone?: string; password?: string };
      try { body = await req.json() as typeof body; } catch { return json({ error: "Invalid request." }, 400, origin); }
      const fullName = String(body.fullName || "").trim().slice(0, 100);
      const email = String(body.email || "").trim().toLowerCase();
      const phone = String(body.phone || "").trim().slice(0, 30);
      const password = String(body.password || "");
      if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || phone.length < 7 || password.length < 9 || password.length > 128) {
        return json({ error: "Enter your name, a valid email, phone number and a password of at least 9 characters." }, 400, origin);
      }
      const salt = randomToken(16), hash = await passwordHash(password, salt, NEW_PASSWORD_ITERATIONS), id = crypto.randomUUID();
      try {
        await env.DB.prepare("INSERT INTO accounts (id,full_name,email,phone,password_hash,password_salt,password_iterations) VALUES (?,?,?,?,?,?,?)")
          .bind(id, fullName, email, phone, hash, salt, NEW_PASSWORD_ITERATIONS).run();
        const token = await createAuthToken(env,id,"verify_email",24);
        const verifyUrl = env.PUBLIC_BASE_URL + "/api/auth/verify?token=" + encodeURIComponent(token);
        try {
          await sendAccountEmail(env,email,"Verify your Folio email address",
            "<div style='font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#172638'><h1>Verify your email</h1><p>Hello "+escapeHtml(fullName)+",</p><p>Confirm your email address to activate your Folio account.</p><p><a href='"+verifyUrl+"' style='display:inline-block;padding:13px 20px;background:#172638;color:#fff;text-decoration:none;border-radius:7px'>Verify email address</a></p><p>This link expires in 24 hours. If you did not create this account, you can ignore this email.</p></div>");
        } catch {
          return json({ message: "Your account was created, but the verification email could not be sent. Use Resend verification after email delivery is configured." }, 201, origin);
        }
        return json({ message: "Account created. Check your email for the verification link." }, 201, origin);
      } catch (error) {
        if (/unique|constraint/i.test(error instanceof Error ? error.message : "")) return json({ error: "An account with this email already exists." }, 409, origin);
        return json({ error: "Unable to create your account right now." }, 500, origin);
      }
    }
    if (path === "/api/auth/login" && req.method === "POST") {
      if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, origin);
      let body: { email?: string; password?: string };
      try { body = await req.json() as typeof body; } catch { return json({ error: "Invalid request." }, 400, origin); }
      const email = String(body.email || "").trim().toLowerCase(), password = String(body.password || "");
      const account = await env.DB.prepare("SELECT id,full_name,email,phone,password_hash,password_salt,password_iterations,email_verified_at FROM accounts WHERE email=? COLLATE NOCASE")
        .bind(email).first<{id:string;full_name:string;email:string;phone:string;password_hash:string;password_salt:string;password_iterations:number;email_verified_at:string|null}>();
      if (!account || !password || (await passwordHash(password, account.password_salt, account.password_iterations || DEFAULT_PASSWORD_ITERATIONS)) !== account.password_hash) {
        return json({ error: "Email or password is incorrect." }, 401, origin);
      }
      if (!account.email_verified_at) return json({ error: "Please verify your email address before signing in. Check your inbox for the verification link." }, 403, origin);
      const token = randomToken();
      await env.DB.prepare("INSERT INTO sessions (id,account_id,token_hash,expires_at) VALUES (?,?,?,datetime('now','+30 days'))")
        .bind(crypto.randomUUID(), account.id, await sha256(token)).run();
      const sub = await env.DB.prepare("SELECT status,expires_at FROM subscriptions WHERE account_id=?").bind(account.id).first<{status:string;expires_at:string|null}>();
      const premium = Boolean(sub?.status === "active" && sub.expires_at && new Date(sub.expires_at).getTime() > Date.now());
      return sessionResponse({ account: { id: account.id, fullName: account.full_name, email: account.email, phone: account.phone }, premium, subscription: sub || null }, token, 200, origin);
    }
    if (path === "/api/auth/verify" && req.method === "GET") {
      const token = url.searchParams.get("token") || "";
      if (!/^[a-f0-9]{64}$/.test(token)) return new Response("Invalid or expired verification link.", { status: 400 });
      const row = await env.DB.prepare("SELECT id,account_id FROM auth_tokens WHERE token_hash=? AND purpose='verify_email' AND expires_at>CURRENT_TIMESTAMP")
        .bind(await sha256(token)).first<{id:string;account_id:string}>();
      if (!row) return new Response("This verification link is invalid or has expired. Request a new one from Folio.", { status: 410 });
      await env.DB.prepare("UPDATE accounts SET email_verified_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(row.account_id).run();
      await env.DB.prepare("DELETE FROM auth_tokens WHERE account_id=? AND purpose='verify_email'").bind(row.account_id).run();
      return Response.redirect(env.PUBLIC_BASE_URL + "/?verified=1",302);
    }
    if (path === "/api/auth/verification/resend" && req.method === "POST") {
      if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, origin);
      let body:{email?:string};try{body=await req.json() as typeof body;}catch{return json({error:"Invalid request."},400,origin);}
      const email=String(body.email||"").trim().toLowerCase();
      if(!await allowEmailRequest(env,req,"verify",email)) return json({message:"If an unverified account exists for that email, a new verification link has been sent."},200,origin);
      const account=await env.DB.prepare("SELECT id,full_name,email,email_verified_at FROM accounts WHERE email=? COLLATE NOCASE")
        .bind(email).first<{id:string;full_name:string;email:string;email_verified_at:string|null}>();
      if(account&&!account.email_verified_at){
        try{
          const token=await createAuthToken(env,account.id,"verify_email",24);
          const verifyUrl=env.PUBLIC_BASE_URL+"/api/auth/verify?token="+encodeURIComponent(token);
          await sendAccountEmail(env,account.email,"Verify your Folio email address",
            "<div style='font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#172638'><h1>Verify your email</h1><p>Hello "+escapeHtml(account.full_name)+",</p><p><a href='"+verifyUrl+"' style='display:inline-block;padding:13px 20px;background:#172638;color:#fff;text-decoration:none;border-radius:7px'>Verify email address</a></p><p>This link expires in 24 hours.</p></div>");
        }catch { /* Keep the response generic to avoid account enumeration. */ }
      }
      return json({message:"If an unverified account exists for that email, a new verification link has been sent."},200,origin);
    }
    if (path === "/api/auth/forgot-password" && req.method === "POST") {
      if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, origin);
      let body:{email?:string};try{body=await req.json() as typeof body;}catch{return json({error:"Invalid request."},400,origin);}
      const email=String(body.email||"").trim().toLowerCase();
      if(!await allowEmailRequest(env,req,"reset",email)) return json({message:"If a verified account exists for that email, password reset instructions have been sent."},200,origin);
      const account=await env.DB.prepare("SELECT id,full_name,email FROM accounts WHERE email=? COLLATE NOCASE AND email_verified_at IS NOT NULL")
        .bind(email).first<{id:string;full_name:string;email:string}>();
      if(account){
        try{
          const token=await createAuthToken(env,account.id,"reset_password",1);
          const resetUrl=env.PUBLIC_BASE_URL+"/?reset="+encodeURIComponent(token);
          await sendAccountEmail(env,account.email,"Reset your Folio password",
            "<div style='font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#172638'><h1>Reset your password</h1><p>Hello "+escapeHtml(account.full_name)+",</p><p>Use this link to choose a new password.</p><p><a href='"+resetUrl+"' style='display:inline-block;padding:13px 20px;background:#172638;color:#fff;text-decoration:none;border-radius:7px'>Reset password</a></p><p>This link expires in one hour. If you did not request this, ignore this email.</p></div>");
        }catch { /* Keep the response generic to avoid account enumeration. */ }
      }
      return json({message:"If a verified account exists for that email, password reset instructions have been sent."},200,origin);
    }
    if (path === "/api/auth/reset-password" && req.method === "POST") {
      if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, origin);
      let body:{token?:string;password?:string};try{body=await req.json() as typeof body;}catch{return json({error:"Invalid request."},400,origin);}
      const token=String(body.token||""),password=String(body.password||"");
      if(!/^[a-f0-9]{64}$/.test(token)||password.length<9||password.length>128)return json({error:"Use a valid reset link and a password of at least 9 characters."},400,origin);
      const row=await env.DB.prepare("SELECT id,account_id FROM auth_tokens WHERE token_hash=? AND purpose='reset_password' AND expires_at>CURRENT_TIMESTAMP")
        .bind(await sha256(token)).first<{id:string;account_id:string}>();
      if(!row)return json({error:"This password reset link is invalid or has expired. Request a new one."},410,origin);
      const salt=randomToken(16),hash=await passwordHash(password,salt,NEW_PASSWORD_ITERATIONS);
      await env.DB.prepare("UPDATE accounts SET password_hash=?,password_salt=?,password_iterations=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(hash,salt,NEW_PASSWORD_ITERATIONS,row.account_id).run();
      await env.DB.prepare("DELETE FROM auth_tokens WHERE account_id=? AND purpose='reset_password'").bind(row.account_id).run();
      await env.DB.prepare("DELETE FROM sessions WHERE account_id=?").bind(row.account_id).run();
      return json({message:"Password updated. Sign in with your new password."},200,origin);
    }
    if (path === "/api/auth/logout" && req.method === "POST") {
      const token = cookieToken(req);
      if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
      return sessionResponse({ ok: true }, "", 200, origin);
    }
    if (path === "/api/portfolios" && req.method === "GET") {
      const account = await currentAccount(req, env);
      if (!account) return json({ error: "Please sign in to view your portfolios." }, 401, origin);
      try {
        const result = await env.DB.prepare("SELECT slug,name,content,updated_at FROM portfolios WHERE account_id=? AND published=1 ORDER BY updated_at DESC")
          .bind(account.id).all<{slug:string;name:string;content:string;updated_at:string}>();
        const portfolios = (result.results || []).map(row => ({
          slug: row.slug,
          name: row.name,
          updatedAt: row.updated_at,
          content: JSON.parse(row.content)
        }));
        return json({ portfolios }, 200, origin);
      } catch {
        return json({ error: "Unable to load your portfolios right now." }, 500, origin);
      }
    }
    if (path === "/api/auth/me" && req.method === "GET") {
      const account = await currentAccount(req, env);
      if (!account) return json({ account: null, premium: false }, 200, origin);
      const sub = await env.DB.prepare("SELECT status,starts_at,expires_at FROM subscriptions WHERE account_id=?").bind(account.id).first<{status:string;starts_at:string|null;expires_at:string|null}>();
      const premium = Boolean(sub?.status === "active" && sub.expires_at && new Date(sub.expires_at).getTime() > Date.now());
      return json({ account: { id: account.id, fullName: account.full_name, email: account.email, phone: account.phone }, premium, subscription: sub || null }, 200, origin);
    }
    if (path === "/api/billing/create" && req.method === "POST") {
      if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, origin);
      const account = await currentAccount(req, env);
      if (!account) return json({ error: "Please sign in before subscribing." }, 401, origin);
      let checkoutBody: { phone?: string } = {};
      try { checkoutBody = await req.json() as typeof checkoutBody; } catch { /* empty body is allowed when the account already has a phone */ }
      const phone = String(account.phone || checkoutBody.phone || "").trim();
      if (!/^\+?[0-9 ()-]{8,32}$/.test(phone)) {
        return json({ error: "Please enter a valid phone number before continuing to ToyyibPay." }, 400, origin);
      }
      if (!account.phone) {
        await env.DB.prepare("UPDATE accounts SET phone=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND (phone IS NULL OR phone='')")
          .bind(phone, account.id).run();
      }
      let gateway: Awaited<ReturnType<typeof toyyibPayConfig>>;
      try { gateway = await toyyibPayConfig(env); } catch { return json({ error: "ToyyibPay mode configuration is invalid." }, 503, origin); }
      if (!gateway.secretKey || !gateway.categoryCode) return json({ error: "ToyyibPay is not configured for the selected mode. Add the matching server-side Worker secrets." }, 503, origin);
      const orderId = "FOLIO-" + crypto.randomUUID().replace(/-/g, "").slice(0, 20).toUpperCase();
      await env.DB.prepare("INSERT INTO payments (id,account_id,order_id,amount_sen,status,gateway_mode) VALUES (?,?,?,?, 'pending',?)")
        .bind(crypto.randomUUID(), account.id, orderId, 990, gateway.mode).run();
      try {
        const base = gateway.baseUrl;
        const form = new URLSearchParams({
          userSecretKey: gateway.secretKey,
          categoryCode: gateway.categoryCode,
          billName: "Folio Premium 30 Days",
          billDescription: "Folio Premium subscription for 30 days",
          billPriceSetting: "1",
          billPayorInfo: "1",
          billAmount: "990",
          billReturnUrl: env.PUBLIC_BASE_URL + "/api/billing/return?order_id=" + encodeURIComponent(orderId),
          billCallbackUrl: env.PUBLIC_BASE_URL + "/api/billing/callback",
          billExternalReferenceNo: orderId,
          billTo: account.full_name,
          billEmail: account.email,
          billPhone: phone,
          billContentEmail: "0",
          billChargeToCustomer: "0",
          billExpiryDays: "3"
        });
        const response = await fetch(base + "/index.php/api/createBill", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString() });
        const raw = await response.text();
        let result: any = null;
        try { result = JSON.parse(raw); } catch { /* handled below with a redacted diagnostic */ }
        const billCode = Array.isArray(result) ? result[0]?.BillCode : result?.BillCode;
        if (!response.ok || !billCode) {
          const providerMessage = Array.isArray(result) ? result[0]?.msg : result?.msg ?? result?.result ?? result;
          let diagnostic = typeof providerMessage === "string" ? providerMessage : raw || "INVALID_CREATE_BILL_RESPONSE";
          diagnostic = String(diagnostic)
            .replaceAll(gateway.secretKey, "[REDACTED]")
            .replaceAll(gateway.categoryCode, "[REDACTED]")
            .replace(/[\\r\\n\\t]+/g, " ")
            .trim()
            .slice(0, 180);
          throw new Error("TOYYIBPAY_CREATE_BILL_REJECTED: " + (diagnostic || "EMPTY_RESPONSE"));
        }
        await env.DB.prepare("UPDATE payments SET bill_code=?,updated_at=CURRENT_TIMESTAMP WHERE order_id=?").bind(String(billCode), orderId).run();
        return json({ checkoutUrl: base + "/" + encodeURIComponent(String(billCode)), orderId, amount: "RM9.90", durationDays: 30 }, 200, origin);
      } catch (error) {
        await env.DB.prepare("UPDATE payments SET status='failed',updated_at=CURRENT_TIMESTAMP WHERE order_id=? AND status='pending'").bind(orderId).run();
        const diagnostic = error instanceof Error ? error.message.slice(0, 220) : "UNKNOWN";
        console.error("Folio ToyyibPay create bill failed", { diagnostic, orderId });
        return json({ error: "Unable to create a ToyyibPay bill: " + diagnostic }, 502, origin);
      }
    }
    if (path === "/api/billing/callback" && req.method === "POST") {
      const form = await req.formData();
      const status = String(form.get("status") || ""), orderId = String(form.get("order_id") || "");
      const refno = String(form.get("refno") || ""), billCode = String(form.get("billcode") || "");
      const receivedHash = String(form.get("hash") || "");
      if (!/^[123]$/.test(status) || !orderId || !refno || !billCode) return new Response("Invalid callback", { status: 400 });
      const payment = await env.DB.prepare("SELECT id,account_id,amount_sen,status,bill_code,gateway_mode FROM payments WHERE order_id=?")
        .bind(orderId).first<{id:string;account_id:string;amount_sen:number;status:string;bill_code:string|null;gateway_mode:string|null}>();
      if (!payment || payment.bill_code !== billCode || payment.amount_sen !== 990) return new Response("Payment reference not found", { status: 404 });
      let verifiedGateway: ReturnType<typeof resolveToyyibPayConfig> | null = null;
      for (const candidate of paymentGatewayCandidates(env, payment.gateway_mode || undefined)) {
        if (!candidate.secretKey) continue;
        const expected = callbackHash(candidate.secretKey, status, orderId, refno);
        if (receivedHash.length !== expected.length) continue;
        const left = encoder.encode(receivedHash), right = encoder.encode(expected);
        let diff = 0; for (let i=0;i<left.length;i++) diff |= left[i] ^ right[i];
        if (diff === 0) { verifiedGateway = candidate; break; }
      }
      if (!verifiedGateway) return new Response("Invalid signature", { status: 403 });
      if (status === "3") {
        await env.DB.prepare("UPDATE payments SET status='failed',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'").bind(payment.id).run();
        return new Response("OK", { status: 200 });
      }
      if (status !== "1") return new Response("OK", { status: 200 });
      try {
        const verified = await verifyToyyibPayPayment(env, verifiedGateway, billCode, orderId);
        if (!verified) return new Response("Payment not verified", { status: 403 });
        await activateVerifiedPayment(env, payment.id, refno);
        return new Response("OK", { status: 200 });
      } catch (error) {
        console.error("Folio ToyyibPay activation failed", { orderId, reason: error instanceof Error ? error.message : "UNKNOWN" });
        return new Response("Payment activation will be retried", { status: 503 });
      }
    }
    if (path === "/api/billing/return" && req.method === "GET") {
      const orderId = String(url.searchParams.get("order_id") || "");
      const billCode = String(url.searchParams.get("billcode") || "");
      const statusId = String(url.searchParams.get("status_id") || "");
      if (!orderId || !billCode || statusId !== "1") {
        return Response.redirect(env.PUBLIC_BASE_URL + "/?payment=" + (statusId === "3" ? "failed" : "pending"), 302);
      }
      try {
        const payment = await env.DB.prepare("SELECT id,amount_sen,status,bill_code,gateway_mode FROM payments WHERE order_id=?")
          .bind(orderId).first<{id:string;amount_sen:number;status:string;bill_code:string|null;gateway_mode:string|null}>();
        if (!payment || payment.bill_code !== billCode || payment.amount_sen !== 990) {
          return Response.redirect(env.PUBLIC_BASE_URL + "/?payment=pending", 302);
        }
        const gateway = await verifyPaymentForStoredMode(env, payment.gateway_mode, billCode, orderId);
        if (!gateway) return Response.redirect(env.PUBLIC_BASE_URL + "/?payment=pending", 302);
        await activateVerifiedPayment(env, payment.id, "return-url-verified");
        return Response.redirect(env.PUBLIC_BASE_URL + "/?payment=success", 302);
      } catch (error) {
        console.error("Folio ToyyibPay return verification failed", { orderId, reason: error instanceof Error ? error.message : "UNKNOWN" });
        return Response.redirect(env.PUBLIC_BASE_URL + "/?payment=pending", 302);
      }
    }
    if (path === "/api/billing/reconcile" && req.method === "GET") {
      const account = await currentAccount(req, env);
      if (!account) return json({ premium: false, status: "sign-in-required" }, 401, origin);
      const payment = await env.DB.prepare("SELECT id,order_id,bill_code,amount_sen,gateway_mode FROM payments WHERE account_id=? AND status IN ('pending','paid') AND subscription_activated_at IS NULL ORDER BY created_at DESC LIMIT 1")
        .bind(account.id).first<{id:string;order_id:string;bill_code:string|null;amount_sen:number;gateway_mode:string|null}>();
      if (!payment || !payment.bill_code || payment.amount_sen !== 990) {
        const sub = await env.DB.prepare("SELECT status,expires_at FROM subscriptions WHERE account_id=?").bind(account.id).first<{status:string;expires_at:string|null}>();
        return json({ premium: Boolean(sub?.status === "active" && sub.expires_at && new Date(sub.expires_at).getTime() > Date.now()), status: "no-unsettled-payment" }, 200, origin);
      }
      try {
        const gateway = await verifyPaymentForStoredMode(env, payment.gateway_mode, payment.bill_code, payment.order_id);
        const verified = Boolean(gateway);
        if (verified) await activateVerifiedPayment(env, payment.id, "return-url-reconciled");
        const sub = await env.DB.prepare("SELECT status,expires_at FROM subscriptions WHERE account_id=?").bind(account.id).first<{status:string;expires_at:string|null}>();
        const premium = Boolean(sub?.status === "active" && sub.expires_at && new Date(sub.expires_at).getTime() > Date.now());
        return json({ premium, status: verified ? "paid" : "pending" }, 200, origin);
      } catch {
        return json({ premium: false, status: "verification-unavailable" }, 503, origin);
      }
    }
    if (path === "/api/portfolio/claim" && req.method === "POST") {
      if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, origin);
      const account = await currentAccount(req, env);
      if (!account) return json({ error: "Please sign in before saving this portfolio." }, 401, origin);
      let body: { slug?: string; claimToken?: string };
      try { body = await req.json() as typeof body; } catch { return json({ error: "Invalid JSON request." }, 400, origin); }
      const slug = typeof body.slug === "string" ? body.slug : "";
      if (!/^[a-z0-9-]{1,48}$/.test(slug) || !body.claimToken) return json({ error: "A valid portfolio claim is required." }, 400, origin);
      const row = await env.DB.prepare("SELECT id,account_id,claim_token_hash,created_at FROM portfolios WHERE slug=? AND published=1").bind(slug).first<{id:string;account_id:string|null;claim_token_hash:string|null;created_at:string}>();
      if (!row) return json({ error: "This temporary portfolio is no longer available." }, 404, origin);
      if (row.account_id === account.id) return json({ ok: true, slug, claimed: true }, 200, origin);
      if (row.account_id) return json({ error: "This portfolio has already been saved to another account." }, 409, origin);
      if (Date.now() - new Date(row.created_at + (row.created_at.endsWith("Z") ? "" : "Z")).getTime() >= 7*24*60*60*1000) {
        await env.DB.prepare("DELETE FROM portfolios WHERE id=? AND account_id IS NULL").bind(row.id).run();
        return json({ error: "The 7-day temporary portfolio period has expired." }, 410, origin);
      }
      if (!row.claim_token_hash || await sha256(body.claimToken) !== row.claim_token_hash) return json({ error: "The portfolio claim could not be verified on this device." }, 403, origin);
      const result = await env.DB.prepare("UPDATE portfolios SET account_id=?,claim_token_hash=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND account_id IS NULL AND claim_token_hash=?").bind(account.id,row.id,row.claim_token_hash).run();
      if (!result.meta.changes) return json({ error: "This portfolio was claimed or changed. Refresh and try again." }, 409, origin);
      return json({ ok: true, slug, claimed: true }, 200, origin);
    }
    if (path === "/api/portfolio" && req.method === "POST") {
      if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, origin);
      const declaredLength = Number(req.headers.get("Content-Length") || 0);
      if (declaredLength > 1_000_000) return json({ error: "Portfolio content exceeds the 1 MB limit." }, 413, origin);
      let body: { slug?: string; name?: string; content?: unknown; claimToken?: string };
      try { body = await req.json() as typeof body; } catch { return json({ error: "Invalid JSON request." }, 400, origin); }
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
      const baseSlug = slugify(typeof body.slug === "string" ? body.slug : name);
      if (!name || !baseSlug || !body.content || typeof body.content !== "object" || Array.isArray(body.content)) {
        return json({ error: "A valid portfolio name and content are required." }, 400, origin);
      }
      const contentText = JSON.stringify(body.content);
      if (new TextEncoder().encode(contentText).length > 1_000_000) return json({ error: "Portfolio content exceeds the 1 MB limit." }, 413, origin);
      try {
        const account = await currentAccount(req, env);
        let suffix = 0;
        for (let attempt = 0; attempt < 10000; attempt++) {
          const suffixText = suffix === 0 ? "" : "-" + suffix;
          const slug = baseSlug.slice(0, 48 - suffixText.length) + suffixText;
          const existing = await env.DB.prepare("SELECT id,account_id,claim_token_hash FROM portfolios WHERE slug=?")
            .bind(slug).first<{id:string;account_id:string|null;claim_token_hash:string|null}>();

          if (existing) {
            const ownsRecord = Boolean(account && existing.account_id === account.id);
            const validClaim = Boolean(account && !existing.account_id && existing.claim_token_hash && body.claimToken &&
              await sha256(body.claimToken) === existing.claim_token_hash);
            if (ownsRecord || validClaim) {
              const activeSubscription = await env.DB.prepare("SELECT expires_at FROM subscriptions WHERE account_id=? AND status='active' AND expires_at>CURRENT_TIMESTAMP")
                .bind(account!.id).first<{expires_at:string}>();
              if (!activeSubscription) return json({ error: "An active Folio subscription is required to update a published portfolio." }, 403, origin);
              if (validClaim) {
                await env.DB.prepare("UPDATE portfolios SET account_id=? WHERE id=? AND account_id IS NULL")
                  .bind(account!.id, existing.id).run();
              }
              await env.DB.prepare("UPDATE portfolios SET name=?,content=?,published=1,updated_at=CURRENT_TIMESTAMP WHERE id=?")
                .bind(name, contentText, existing.id).run();
              return json({ id: existing.id, slug, url: env.PUBLIC_BASE_URL + "/" + slug, published: true, claimed: Boolean(account) }, 200, origin);
            }
            suffix++;
            continue;
          }

          const id = crypto.randomUUID(), claimToken = randomToken();
          try {
            await env.DB.prepare("INSERT INTO portfolios (id,slug,name,content,published,account_id,claim_token_hash,created_at,updated_at) VALUES (?,?,?,?,1,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)")
              .bind(id, slug, name, contentText, account?.id || null, await sha256(claimToken)).run();
            return json({ id, slug, url: env.PUBLIC_BASE_URL + "/" + slug, published: true, claimToken }, 201, origin);
          } catch (insertError) {
            const message = insertError instanceof Error ? insertError.message : "";
            if (/unique|constraint/i.test(message)) { suffix++; continue; }
            throw insertError;
          }
        }
        return json({ error: "Unable to generate an available portfolio address. Please try again." }, 503, origin);
      } catch {
        return json({ error: "Unable to publish this portfolio right now." }, 500, origin);
      }
    }
    if (path.startsWith("/avatar/") && path.endsWith(".svg") && req.method === "GET") {
      const slug = path.slice(8, -4);
      if (!/^[a-z0-9-]{1,48}$/.test(slug)) return new Response("Not found", { status: 404 });
      const row = await env.DB.prepare("SELECT content FROM portfolios WHERE slug=? AND published=1").bind(slug).first<{ content: string }>();
      if (!row) return new Response("Not found", { status: 404 });
      try {
        const data = JSON.parse(row.content) as { photoUrl?: string };
        const match = data.photoUrl?.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
        if (!match) return new Response("Profile image not found", { status: 404 });
        const mime = match[1].toLowerCase() === "jpg" ? "jpeg" : match[1].toLowerCase();
        const base64 = match[2].replace(/\s/g, "");
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 128 128"><defs><clipPath id="c"><circle cx="64" cy="64" r="60"/></clipPath></defs><rect width="128" height="128" rx="64" fill="#101713"/><image x="4" y="4" width="120" height="120" preserveAspectRatio="xMidYMid slice" clip-path="url(#c)" xlink:href="data:image/' + mime + ';base64,' + base64 + '"/><circle cx="64" cy="64" r="60" fill="none" stroke="#c6f36b" stroke-width="4"/></svg>';
        return new Response(svg, { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" } });
      } catch {
        return new Response("Profile image unavailable", { status: 404 });
      }
    }
    if (path.startsWith("/avatar/") && path.endsWith(".jpg") && req.method === "GET") {
      const slug = path.slice(8, -4);
      if (!/^[a-z0-9-]{1,48}$/.test(slug)) return new Response("Not found", { status: 404 });
      const row = await env.DB.prepare("SELECT content FROM portfolios WHERE slug=? AND published=1").bind(slug).first<{ content: string }>();
      if (!row) return new Response("Not found", { status: 404 });
      try {
        const data = JSON.parse(row.content) as { photoUrl?: string };
        const match = data.photoUrl?.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
        if (!match) return new Response("Profile image not found", { status: 404 });
        const mime = match[1].toLowerCase() === "jpg" ? "image/jpeg" : "image/" + match[1].toLowerCase();
        const binary = atob(match[2].replace(/\s/g, ""));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return new Response(bytes, { headers: { "Content-Type": mime, "Content-Length": String(bytes.length), "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" } });
      } catch {
        return new Response("Profile image unavailable", { status: 404 });
      }
    }
    if (path.startsWith("/og/") && path.endsWith(".jpg") && req.method === "GET") {
      const slug = path.slice(4, -4);
      if (!/^[a-z0-9-]{1,48}$/.test(slug)) return new Response("Not found", { status: 404 });
      const row = await env.DB.prepare("SELECT content FROM portfolios WHERE slug=? AND published=1").bind(slug).first<{ content: string }>();
      if (!row) return new Response("Not found", { status: 404 });
      try {
        const data = JSON.parse(row.content) as { photoUrl?: string; socialImage?: string };
        const imageData = data.socialImage || data.photoUrl;
        const match = imageData?.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
        if (!match) return new Response("Profile image not found", { status: 404 });
        const mime = match[1].toLowerCase() === "jpg" ? "image/jpeg" : "image/" + match[1].toLowerCase();
        const binary = atob(match[2].replace(/\s/g, ""));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return new Response(bytes, { headers: { "Content-Type": mime, "Content-Length": String(bytes.length), "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" } });
      } catch {
        return new Response("Profile image unavailable", { status: 404 });
      }
    }
    if (path.startsWith("/og/") && path.endsWith(".svg") && req.method === "GET") {
      const slug = path.slice(4, -4);
      if (!/^[a-z0-9-]{1,48}$/.test(slug)) return new Response("Not found", { status: 404 });
      const row = await env.DB.prepare("SELECT name,content FROM portfolios WHERE slug=? AND published=1").bind(slug).first<{ name: string; content: string }>();
      if (!row) return new Response("Not found", { status: 404 });
      const data = JSON.parse(row.content) as { name?: string; headline?: string };
      const safe = (v: string) => v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");
      const name = safe(data.name || row.name);
      const headline = safe(data.headline || "Professional Portfolio");
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#101613"/><circle cx="1030" cy="80" r="360" fill="#c6f36b" opacity=".08"/><text x="88" y="100" fill="#c6f36b" font-family="Arial" font-size="25" letter-spacing="8">FOLIO / BY GOMOGIE</text><text x="88" y="315" fill="#f5f5ee" font-family="Arial" font-size="68" font-weight="700">' + name + '</text><text x="90" y="390" fill="#c6f36b" font-family="Arial" font-size="30">' + headline + '</text><path d="M88 485H1112" stroke="#ffffff" stroke-opacity=".2"/><text x="88" y="545" fill="#a9b2a9" font-family="Arial" font-size="20">PROFESSIONAL DIGITAL PORTFOLIO</text></svg>';
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=300" } });
    }
    const prefix = "/api/portfolio/";
    if (path.startsWith(prefix) && req.method === "GET") {
      const slug = path.slice(prefix.length);
      if (!/^[a-z0-9-]{1,48}$/.test(slug)) return json({ error: "Portfolio not found." }, 404, origin);
      try {
        const row = await env.DB.prepare("SELECT id,slug,name,content,updated_at,created_at,account_id FROM portfolios WHERE slug=? AND published=1")
          .bind(slug).first<{ id:string;slug: string; name: string; content: string; updated_at: string;created_at:string;account_id:string|null }>();
        if (!row) return json({ error: "Portfolio not found." }, 404, origin);
        if (!row.account_id && Date.now()-new Date(row.created_at+(row.created_at.endsWith("Z")?"":"Z")).getTime()>=7*24*60*60*1000) { await env.DB.prepare("DELETE FROM portfolios WHERE id=? AND account_id IS NULL").bind(row.id).run(); return json({ error: "This 7-day temporary portfolio has expired." },404,origin); }
        return json({ ...row, isTemporary: !row.account_id, content: JSON.parse(row.content) }, 200, origin);
      } catch {
        return json({ error: "Unable to load this portfolio right now." }, 500, origin);
      }
    }
    if (path.startsWith("/api/")) return json({ error: "Not found" }, 404, origin);

    // Serve the shared React app for people, but inject portfolio-specific
    // Open Graph metadata into the HTML response for WhatsApp and other crawlers.
    // Social crawlers do not execute the React app, so client-side meta tags are not enough.
    if ((req.method === "GET" || req.method === "HEAD") && path !== "/" && !path.startsWith("/assets/") && !path.includes(".")) {
      const slug = path.slice(1);
      if (/^[a-z0-9-]{1,48}$/.test(slug)) {
        const row = await env.DB.prepare("SELECT slug,name,content,created_at,account_id FROM portfolios WHERE slug=? AND published=1")
          .bind(slug).first<{slug:string;name:string;content:string;created_at:string;account_id:string|null}>();
        if (row && (row.account_id || Date.now()-new Date(row.created_at+(row.created_at.endsWith("Z")?"":"Z")).getTime()<7*24*60*60*1000)) {
          try {
            const data = JSON.parse(row.content) as {name?:string;headline?:string;photoUrl?:string;socialImage?:string;experience?:{role?:string}[]};
            const escapeAttr = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]!));
            const name = String(data.name || row.name).trim();
            const parsedHeadline = String(data.headline || "").replace(/^[•●▪◦‣*\\s]+/, "").replace(/[&,:;–—-]+\\s*$/, "").trim();
            const firstRole = Array.isArray(data.experience) ? String(data.experience[0]?.role || "").trim() : "";
            const headline = parsedHeadline && !/^(professional portfolio|professional profile)$/i.test(parsedHeadline) ? parsedHeadline : firstRole;
            const description = (headline || "Explore this professional's experience, expertise and selected work.").replace(/\\s+/g, " ").trim().slice(0,155);
            let imageUrl = `${env.PUBLIC_BASE_URL}/og/${row.slug}.svg`;
            if (data.socialImage && /^data:image\\/(jpeg|jpg|png|webp);base64,/i.test(data.socialImage)) {
              imageUrl = `${env.PUBLIC_BASE_URL}/og/${row.slug}.jpg?v=3`;
            } else if (data.photoUrl) {
              if (/^data:image\\/(jpeg|jpg|png|webp);base64,/i.test(data.photoUrl)) imageUrl = `${env.PUBLIC_BASE_URL}/og/${row.slug}.jpg`;
              else {
                try { const candidate = new URL(data.photoUrl, env.PUBLIC_BASE_URL); if (candidate.protocol === "https:" || candidate.protocol === "http:") imageUrl = candidate.href; } catch { /* use generated portfolio image */ }
              }
            }
            const appUrl = new URL(req.url);
            appUrl.pathname = "/";
            appUrl.search = "";
            const assetResponse = await env.ASSETS.fetch(new Request(appUrl.toString(), {method:"GET",headers:req.headers}));
            if (assetResponse.ok) {
              let html = await assetResponse.text();
              const title = `${name} — Folio`;
              const replacements: [RegExp,string][] = [
                [/<title>[^<]*<\\/title>/i, `<title>${escapeAttr(title)}</title>`],
                [/<meta name="description" content="[^"]*"\\s*\\/>/i, `<meta name="description" content="${escapeAttr(description)}" />`],
                [/<link rel="canonical" href="[^"]*"\\s*\\/>/i, `<link rel="canonical" href="${escapeAttr(env.PUBLIC_BASE_URL+"/"+row.slug)}" />`],
                [/<meta property="og:type" content="[^"]*"\\s*\\/>/i, `<meta property="og:type" content="profile" />`],
                [/<meta property="og:url" content="[^"]*"\\s*\\/>/i, `<meta property="og:url" content="${escapeAttr(env.PUBLIC_BASE_URL+"/"+row.slug)}" />`],
                [/<meta property="og:title" content="[^"]*"\\s*\\/>/i, `<meta property="og:title" content="${escapeAttr(title)}" />`],
                [/<meta property="og:description" content="[^"]*"\\s*\\/>/i, `<meta property="og:description" content="${escapeAttr(description)}" />`],
                [/<meta property="og:image" content="[^"]*"\\s*\\/>/i, `<meta property="og:image" content="${escapeAttr(imageUrl)}" />`],
                [/<meta property="og:image:secure_url" content="[^"]*"\\s*\\/>/i, `<meta property="og:image:secure_url" content="${escapeAttr(imageUrl)}" />`],
                [/<meta property="og:image:alt" content="[^"]*"\\s*\\/>/i, `<meta property="og:image:alt" content="${escapeAttr(title+" portfolio")}" />`],
                [/<meta name="twitter:title" content="[^"]*"\\s*\\/>/i, `<meta name="twitter:title" content="${escapeAttr(title)}" />`],
                [/<meta name="twitter:description" content="[^"]*"\\s*\\/>/i, `<meta name="twitter:description" content="${escapeAttr(description)}" />`],
                [/<meta name="twitter:image" content="[^"]*"\\s*\\/>/i, `<meta name="twitter:image" content="${escapeAttr(imageUrl)}" />`]
              ];
              for (const [pattern,value] of replacements) html = html.replace(pattern,value);
              return new Response(req.method === "HEAD" ? null : html, {status:200,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"public, max-age=60, s-maxage=300","Vary":"Accept-Encoding","X-Content-Type-Options":"nosniff"}});
            }
          } catch (error) {
            console.error("Folio portfolio metadata injection failed", {slug,reason:error instanceof Error?error.message:"UNKNOWN"});
          }
        }
      }
      const appUrl = new URL(req.url);
      appUrl.pathname = "/";
      appUrl.search = "";
      return env.ASSETS.fetch(new Request(appUrl.toString(), { method: req.method, headers: req.headers }));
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
  ,
  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
    await env.DB.prepare("DELETE FROM portfolios WHERE account_id IS NULL AND created_at <= datetime('now','-7 days')").run();
  }
};
