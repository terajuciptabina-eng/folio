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
  PAYPAL_MODE?: string;
  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  PAYPAL_PLAN_ID?: string;
  PAYPAL_PLAN_ID_MYR?: string;
  PAYPAL_PLAN_ID_USD?: string;
  PAYPAL_WEBHOOK_ID?: string;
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
async function verifyPaymentForStoredMode(env: Env, storedMode: string | null | undefined, billCode: string, orderId: string, expectedAmountSen=990) {
  for (const gateway of paymentGatewayCandidates(env, storedMode || undefined)) {
    if (!gateway.secretKey) continue;
    try { if (await verifyToyyibPayPayment(env, gateway, billCode, orderId, expectedAmountSen)) return gateway; }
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

function paypalApiBase(env: Env) {
  return String(env.PAYPAL_MODE || "sandbox").trim().toLowerCase() === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";
}
async function paypalAccessToken(env: Env) {
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) throw new Error("PayPal API credentials are not configured.");
  const credentials = btoa(env.PAYPAL_CLIENT_ID + ":" + env.PAYPAL_CLIENT_SECRET);
  const response = await fetch(paypalApiBase(env) + "/v1/oauth2/token", {
    method: "POST",
    headers: { Authorization: "Basic " + credentials, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials"
  });
  if (!response.ok) throw new Error("PayPal authentication failed (" + response.status + ").");
  const data = await response.json() as { access_token?: string };
  if (!data.access_token) throw new Error("PayPal did not return an access token.");
  return data.access_token;
}
async function verifyPayPalWebhook(env: Env, headers: Headers, event: unknown) {
  if (!env.PAYPAL_WEBHOOK_ID) throw new Error("PayPal webhook ID is not configured.");
  const token = await paypalAccessToken(env);
  const response = await fetch(paypalApiBase(env) + "/v1/notifications/verify-webhook-signature", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({
      auth_algo: headers.get("paypal-auth-algo"),
      cert_url: headers.get("paypal-cert-url"),
      transmission_id: headers.get("paypal-transmission-id"),
      transmission_sig: headers.get("paypal-transmission-sig"),
      transmission_time: headers.get("paypal-transmission-time"),
      webhook_id: env.PAYPAL_WEBHOOK_ID,
      webhook_event: event
    })
  });
  if (!response.ok) return false;
  const result = await response.json() as { verification_status?: string };
  return result.verification_status === "SUCCESS";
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
      if (path === "/api/admin/pricing" && req.method === "GET") {
        const rows=await env.DB.prepare("SELECT setting_key,setting_value FROM admin_settings WHERE setting_key IN ('premium_price_myr_sen','premium_price_usd_cents','paypal_plan_id_myr','paypal_plan_id_usd')").all<{setting_key:string;setting_value:string}>();
        const s=Object.fromEntries((rows.results||[]).map(r=>[r.setting_key,r.setting_value]));
        return json({priceMyr:Number(s.premium_price_myr_sen||990)/100,priceUsd:Number(s.premium_price_usd_cents||290)/100,paypalPlanMyr:s.paypal_plan_id_myr||"",paypalPlanUsd:s.paypal_plan_id_usd||""},200,origin);
      }
      if (path === "/api/admin/pricing" && req.method === "PUT") {
        let b:{priceMyr?:number;priceUsd?:number;paypalPlanMyr?:string;paypalPlanUsd?:string};try{b=await req.json() as typeof b}catch{return json({error:"Invalid pricing settings."},400,origin)}
        const myr=Math.round(Number(b.priceMyr)*100),usd=Math.round(Number(b.priceUsd)*100),pm=String(b.paypalPlanMyr||"").trim(),pu=String(b.paypalPlanUsd||"").trim();
        if(!Number.isSafeInteger(myr)||myr<100||myr>10000000||!Number.isSafeInteger(usd)||usd<100||usd>10000000||Math.abs(Number(b.priceMyr)*100-myr)>0.001||Math.abs(Number(b.priceUsd)*100-usd)>0.001)return json({error:"Enter valid prices with at most two decimal places."},400,origin);
        if((myr!==990&&!pm)||(usd!==290&&!pu))return json({error:"A matching PayPal Plan ID is required whenever a PayPal price changes."},409,origin);
        const entries:[string,string][]=[["premium_price_myr_sen",String(myr)],["premium_price_usd_cents",String(usd)],["paypal_plan_id_myr",pm],["paypal_plan_id_usd",pu]];
        await env.DB.batch(entries.map(([k,v])=>env.DB.prepare("INSERT INTO admin_settings (setting_key,setting_value,updated_by,updated_at) VALUES (?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").bind(k,v,actor.email)));
        await audit("pricing.updated","premium_pricing",{priceMyrSen:myr,priceUsdCents:usd});
        return json({ok:true},200,origin);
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
        // Each payment stores gateway_mode at creation. Verification uses that stored mode,
        // so switching the active mode must not be blocked by unrelated pending orders.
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
    if (path === "/api/billing/options" && req.method === "GET") {
      const country=String(req.headers.get("cf-ipcountry")||"XX").toUpperCase();
      const rows=await env.DB.prepare("SELECT setting_key,setting_value FROM admin_settings WHERE setting_key IN ('premium_price_myr_sen','premium_price_usd_cents')").all<{setting_key:string;setting_value:string}>();
      const s=Object.fromEntries((rows.results||[]).map(r=>[r.setting_key,r.setting_value]));
      const amount=country==="MY"?Number(s.premium_price_myr_sen||990)/100:Number(s.premium_price_usd_cents||290)/100;
      return json({country,providers:country==="MY"?["toyyibpay","paypal"]:["paypal"],currency:country==="MY"?"MYR":"USD",amount:amount.toFixed(2),durationDays:30},200,origin);
    }
    if (path === "/api/billing/paypal/create" && req.method === "POST") {
      const country = String(req.headers.get("cf-ipcountry") || "XX").toUpperCase();
      if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, origin);
      const account = await currentAccount(req, env);
      if (!account) return json({ error: "Please sign in before subscribing." }, 401, origin);
      const rows=await env.DB.prepare("SELECT setting_key,setting_value FROM admin_settings WHERE setting_key IN ('premium_price_myr_sen','premium_price_usd_cents','paypal_plan_id_myr','paypal_plan_id_usd')").all<{setting_key:string;setting_value:string}>();
      const s=Object.fromEntries((rows.results||[]).map(r=>[r.setting_key,r.setting_value]));
      const currency=country==="MY"?"MYR":"USD", amountMinor=country==="MY"?Number(s.premium_price_myr_sen||990):Number(s.premium_price_usd_cents||290);
      const paypalPlanId=country==="MY"?(s.paypal_plan_id_myr||env.PAYPAL_PLAN_ID_MYR):(s.paypal_plan_id_usd||env.PAYPAL_PLAN_ID_USD||env.PAYPAL_PLAN_ID);
      if(!paypalPlanId)return json({error:"Configure a PayPal plan matching "+currency+" "+(amountMinor/100).toFixed(2)+"."},503,origin);
      try {
        const token = await paypalAccessToken(env);
        const response = await fetch(paypalApiBase(env) + "/v1/billing/subscriptions", {
          method: "POST",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Prefer: "return=representation" },
          body: JSON.stringify({
            plan_id: paypalPlanId,
            custom_id: account.id,
            subscriber: { name: { given_name: account.full_name.slice(0, 120) }, email_address: account.email },
            application_context: {
              brand_name: "Folio by GomoGie",
              locale: "en-MY",
              user_action: "SUBSCRIBE_NOW",
              shipping_preference: "NO_SHIPPING",
              return_url: env.PUBLIC_BASE_URL + "/api/billing/paypal/return",
              cancel_url: env.PUBLIC_BASE_URL + "/?payment=cancelled"
            }
          })
        });
        const data = await response.json() as { id?: string; status?: string; name?: string; message?: string; debug_id?: string; details?: Array<{ issue?: string; description?: string }> ; links?: Array<{ rel?: string; href?: string }> };
        const approval = data.links?.find(link => link.rel === "approve")?.href;
        if (!response.ok || !data.id || !approval || !/^https:\/\//i.test(approval)) {
          const paypalIssue = data.details?.map(item => item.issue).filter(Boolean).join(", ") || data.name || "UNKNOWN";
          console.error("Folio PayPal subscription creation failed", { status: response.status, paypalStatus: data.status || "unknown", paypalIssue, debugId: data.debug_id || "none", currency, planConfigured: Boolean(paypalPlanId), mode: String(env.PAYPAL_MODE || "sandbox").toLowerCase() });
          return json({ error: "PayPal subscription creation failed.", diagnostic: { httpStatus: response.status, issue: paypalIssue, debugId: data.debug_id || null, mode: String(env.PAYPAL_MODE || "sandbox").toLowerCase(), currency } }, 502, origin);
        }
        await env.DB.prepare("INSERT INTO paypal_subscriptions (account_id,subscription_id,status,currency,amount_minor) VALUES (?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET subscription_id=excluded.subscription_id,status=excluded.status,currency=excluded.currency,amount_minor=excluded.amount_minor,updated_at=CURRENT_TIMESTAMP")
          .bind(account.id,data.id,data.status||"APPROVAL_PENDING",currency,amountMinor).run();
        return json({ checkoutUrl: approval, subscriptionId: data.id, provider: "paypal" }, 200, origin);
      } catch (error) {
        console.error("Folio PayPal subscription setup failed", { reason: error instanceof Error ? error.message : "UNKNOWN" });
        return json({ error: "PayPal is temporarily unavailable or not configured." }, 503, origin);
      }
    }
    if (path === "/api/billing/paypal/webhook" && req.method === "POST") {
      let event: any;
      try { event = await req.json(); } catch { return new Response("Invalid event", { status: 400 }); }
      try {
        if (!await verifyPayPalWebhook(env, req.headers, event)) return new Response("Invalid PayPal signature", { status: 403 });
      } catch (error) {
        console.error("Folio PayPal webhook verification failed", { reason: error instanceof Error ? error.message : "UNKNOWN" });
        return new Response("Webhook verification unavailable", { status: 503 });
      }
      const eventType = String(event?.event_type || "");
      const resource = event?.resource || {};
      const subscriptionId = String(resource?.billing_agreement_id || resource?.id || "");
      if (eventType === "BILLING.SUBSCRIPTION.ACTIVATED" || eventType === "BILLING.SUBSCRIPTION.UPDATED") {
        const id = String(resource?.id || "");
        if (id) await env.DB.prepare("UPDATE paypal_subscriptions SET status=?,updated_at=CURRENT_TIMESTAMP WHERE subscription_id=?")
          .bind(String(resource.status || "ACTIVE"), id).run();
        return new Response("OK", { status: 200 });
      }
      if (eventType === "BILLING.SUBSCRIPTION.CANCELLED" || eventType === "BILLING.SUBSCRIPTION.SUSPENDED" || eventType === "BILLING.SUBSCRIPTION.EXPIRED") {
        const id = String(resource?.id || "");
        if (id) await env.DB.prepare("UPDATE paypal_subscriptions SET status=?,updated_at=CURRENT_TIMESTAMP WHERE subscription_id=?")
          .bind(String(resource.status || eventType.split(".").pop()), id).run();
        return new Response("OK", { status: 200 });
      }
      if (eventType === "PAYMENT.SALE.COMPLETED") {
        const saleId = String(resource?.id || "");
        const agreementId = String(resource?.billing_agreement_id || subscriptionId);
        const amount = resource?.amount || {};
        const value = Number(amount.total ?? amount.value ?? NaN);
        const currency = String(amount.currency ?? amount.currency_code ?? "");
        if(!saleId||!agreementId||!Number.isFinite(value)||!["MYR","USD"].includes(currency))return new Response("Invalid Folio Premium payment",{status:400});
        const link=await env.DB.prepare("SELECT account_id,currency,amount_minor FROM paypal_subscriptions WHERE subscription_id=?").bind(agreementId).first<{account_id:string;currency:string|null;amount_minor:number|null}>();
        const expectedAmount=link?.amount_minor??(currency==="MYR"?990:currency==="USD"?290:-1);
        if(!link||(link.currency&&link.currency!==currency)||Math.round(value*100)!==expectedAmount)return new Response("Payment does not match subscription price",{status:400});
        if (!link) return new Response("Subscription not found", { status: 404 });
        const paymentId = crypto.randomUUID();
        const orderId = "PAYPAL-" + saleId.slice(0, 80);
        await env.DB.prepare("INSERT OR IGNORE INTO payments (id,account_id,order_id,amount_sen,status,gateway_mode,gateway_provider,provider_transaction_id,paid_at) VALUES (?,?,?,?, 'paid',?,'paypal',?,CURRENT_TIMESTAMP)")
          .bind(paymentId, link.account_id, orderId, expectedAmount, String(env.PAYPAL_MODE || "sandbox").toLowerCase(), saleId).run();
        const payment = await env.DB.prepare("SELECT id FROM payments WHERE order_id=? AND status='paid' AND subscription_activated_at IS NULL")
          .bind(orderId).first<{ id: string }>();
        if (payment) await activateVerifiedPayment(env, payment.id, saleId);
        return new Response("OK", { status: 200 });
      }
      return new Response("Event ignored", { status: 200 });
    }
    if (path === "/api/billing/paypal/return" && req.method === "GET") {
      const subscriptionId = String(url.searchParams.get("subscription_id") || url.searchParams.get("ba_token") || "").trim();
      if (!subscriptionId || !/^[A-Z0-9-]{5,80}$/i.test(subscriptionId)) {
        return Response.redirect(env.PUBLIC_BASE_URL + "/?payment=pending", 302);
      }
      try {
        const linked = await env.DB.prepare("SELECT account_id FROM paypal_subscriptions WHERE subscription_id=?")
          .bind(subscriptionId).first<{ account_id: string }>();
        if (!linked) return Response.redirect(env.PUBLIC_BASE_URL + "/?payment=pending", 302);
        const token = await paypalAccessToken(env);
        const response = await fetch(paypalApiBase(env) + "/v1/billing/subscriptions/" + encodeURIComponent(subscriptionId), {
          headers: { Authorization: "Bearer " + token, Accept: "application/json" }
        });
        if (!response.ok) {
          console.error("Folio PayPal return verification failed", { status: response.status });
          return Response.redirect(env.PUBLIC_BASE_URL + "/?payment=pending", 302);
        }
        const details = await response.json() as { id?: string; status?: string };
        if (details.id !== subscriptionId) return Response.redirect(env.PUBLIC_BASE_URL + "/?payment=pending", 302);
        await env.DB.prepare("UPDATE paypal_subscriptions SET status=?,updated_at=CURRENT_TIMESTAMP WHERE subscription_id=?")
          .bind(String(details.status || "APPROVAL_PENDING"), subscriptionId).run();
        const result = String(details.status || "").toUpperCase() === "ACTIVE" ? "success" : "pending";
        return Response.redirect(env.PUBLIC_BASE_URL + "/?payment=" + result, 302);
      } catch (error) {
        console.error("Folio PayPal return verification error", { reason: error instanceof Error ? error.message : "UNKNOWN" });
        return Response.redirect(env.PUBLIC_BASE_URL + "/?payment=pending", 302);
      }
    }
    if (path === "/api/billing/create" && req.method === "POST") {
      if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, origin);
      const country = String(req.headers.get("cf-ipcountry") || "XX").toUpperCase();
      if (country !== "MY") return json({ error: "ToyyibPay checkout is available only in Malaysia. Please use PayPal." }, 403, origin);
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
      const price=await env.DB.prepare("SELECT setting_value FROM admin_settings WHERE setting_key='premium_price_myr_sen'").first<{setting_value:string}>();
      const amountSen=Number(price?.setting_value||990);
      if(!Number.isSafeInteger(amountSen)||amountSen<100)return json({error:"Premium pricing is invalid."},503,origin);
      await env.DB.prepare("INSERT INTO payments (id,account_id,order_id,amount_sen,status,gateway_mode) VALUES (?,?,?,?, 'pending',?)")
        .bind(crypto.randomUUID(),account.id,orderId,amountSen,gateway.mode).run();
      try {
        const base = gateway.baseUrl;
        const form = new URLSearchParams({
          userSecretKey: gateway.secretKey,
          categoryCode: gateway.categoryCode,
          billName: "Folio Premium 30 Days",
          billDescription: "Folio Premium subscription for 30 days",
          billPriceSetting: "1",
          billPayorInfo: "1",
          billAmount: String(amountSen),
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
        return json({ checkoutUrl: base + "/" + encodeURIComponent(String(billCode)), orderId, amount: "RM"+(amountSen/100).toFixed(2), durationDays: 30 }, 200, origin);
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
      if (!payment || payment.bill_code !== billCode || payment.amount_sen < 100) return new Response("Payment reference not found", { status: 404 });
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
        const verified = await verifyToyyibPayPayment(env, verifiedGateway, billCode, orderId, payment.amount_sen);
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
        if (!payment || payment.bill_code !== billCode || payment.amount_sen < 100) {
          return Response.redirect(env.PUBLIC_BASE_URL + "/?payment=pending", 302);
        }
        const gateway = await verifyPaymentForStoredMode(env, payment.gateway_mode, billCode, orderId, payment.amount_sen);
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
      if (!payment || !payment.bill_code || payment.amount_sen < 100) {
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
    if (path.startsWith("/api/portfolio/") && req.method === "DELETE") {
      if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, origin);
      const account = await currentAccount(req, env);
      if (!account) return json({ error: "Please sign in to delete this portfolio." }, 401, origin);
      const slug = path.slice("/api/portfolio/".length);
      if (!/^[a-z0-9-]{1,48}$/.test(slug)) return json({ error: "A valid portfolio address is required." }, 400, origin);
      try {
        const result = await env.DB.prepare("DELETE FROM portfolios WHERE slug=? AND account_id=? AND published=1")
          .bind(slug, account.id).run();
        if (!result.meta.changes) return json({ error: "Portfolio not found or you do not have permission to delete it." }, 404, origin);
        return json({ ok: true, deleted: true, slug }, 200, origin);
      } catch (error) {
        console.error("Folio portfolio deletion failed", { slug, reason: error instanceof Error ? error.message : "UNKNOWN" });
        return json({ error: "Unable to delete this portfolio right now. No changes were confirmed." }, 500, origin);
      }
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

    // Published portfolio URLs are rendered directly by the Worker.
    // This avoids SPA fallback routing the public URL back to the homepage.
    if ((req.method === "GET" || req.method === "HEAD") && path !== "/" && !path.startsWith("/assets/") && !path.includes(".")) {
      const slug = path.slice(1);
      if (!/^[a-z0-9-]{1,48}$/.test(slug)) return new Response("Not found", { status: 404 });
      try {
        const row = await env.DB.prepare("SELECT id,slug,name,content,updated_at,created_at,account_id FROM portfolios WHERE slug=? AND published=1")
          .bind(slug).first<{ id:string;slug: string; name: string; content: string; updated_at: string;created_at:string;account_id:string|null }>();
        if (row && !row.account_id && Date.now()-new Date(row.created_at+(row.created_at.endsWith("Z")?"":"Z")).getTime()>=7*24*60*60*1000) { await env.DB.prepare("DELETE FROM portfolios WHERE id=? AND account_id IS NULL").bind(row.id).run(); }
        if (!row || (!row.account_id && Date.now()-new Date(row.created_at+(row.created_at.endsWith("Z")?"":"Z")).getTime()>=7*24*60*60*1000)) return new Response("<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>Portfolio unavailable | Folio</title></head><body style=\"font:16px Arial;padding:10vh 8vw;color:#172638\"><h1>Portfolio unavailable</h1><p>This portfolio link could not be found.</p><a href=\"/\">Visit Folio</a></body></html>", { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
        const data = JSON.parse(row.content) as {
          name?: string; photoUrl?: string; socialImage?: string; headline?: string; summary?: string; email?: string; phone?: string; location?: string; website?: string; linkedin?: string;
          template?: string; skills?: string[]; experience?: { role?: string; company?: string; dates?: string; description?: string }[];
          projects?: { name?: string; description?: string }[]; education?: string[]; courses?: string[];
        };
        const templateId = ["executive","creative","developer","professional"].includes(String(data.template)) ? String(data.template) : "professional";
        const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", "\"":"&quot;", "'":"&#39;" }[c]!));
        const list = (items: unknown, render: (item: any, i: number) => string) => Array.isArray(items) ? items.map(render).join("") : "";
        const title = esc(data.name || row.name);
        const projects = Array.isArray(data.projects) ? data.projects : [];
        const experience = Array.isArray(data.experience) ? data.experience : [];
        const skills = Array.isArray(data.skills) ? data.skills : [];
        const education = Array.isArray(data.education) ? data.education : [];
        const courses = Array.isArray(data.courses) ? data.courses : [];
        const initials = String(data.name || row.name).split(/\s+/).map(x => x[0]).slice(0,2).join("").toUpperCase();
        const parsedHeadline = String(data.headline || "").replace(/^[•●▪◦‣*\s]+/, "").replace(/[&,:;–—-]+\s*$/, "").trim();
        const heroHeadline = parsedHeadline && !/^(professional portfolio|professional profile)$/i.test(parsedHeadline)
          ? parsedHeadline
          : String(experience[0]?.role || "").trim();
        const metaDescription = String(parsedHeadline || experience[0]?.role || "Explore this professional's experience, expertise and selected work.")
          .replace(/\s+/g, " ").trim().slice(0, 155);
        const fallbackOgImage = `${env.PUBLIC_BASE_URL}/og/${row.slug}.svg`;
        let socialImage = fallbackOgImage;
        if (data.socialImage && /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(data.socialImage)) {
          socialImage = `${env.PUBLIC_BASE_URL}/og/${row.slug}.jpg?v=3`;
        } else if (data.photoUrl) {
          if (/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(data.photoUrl)) {
            socialImage = `${env.PUBLIC_BASE_URL}/og/${row.slug}.jpg`;
          } else {
            try {
              const candidate = new URL(data.photoUrl, env.PUBLIC_BASE_URL);
              if (candidate.protocol === "https:" || candidate.protocol === "http:") socialImage = candidate.href;
            } catch { /* Use the generated Folio preview image. */ }
          }
        }
        const projectMarkup = list(projects,(x,i)=>`<article class="work-card"><div class="work-art art-${i%4}"><span>0${i+1}</span><b>${esc(x.name)}</b><i>SELECTED WORK</i></div><div class="work-copy"><div><span class="eyebrow">PROJECT / 0${i+1}</span><h3>${esc(x.name)}</h3></div>${x.description?`<p>${esc(x.description)}</p>`:""}</div></article>`);
        const careerMarkup = list(experience,(x,i)=>`<article class="career-row"><div class="career-index">0${i+1}</div><div class="career-main"><div class="career-date">${esc(x.dates)}</div><h3>${esc(x.role || x.company)}</h3><div class="career-company">${esc(x.company)}</div>${x.description?`<ul class="career-points">${x.description.split(" • ").map((point:string)=>`<li>${esc(point)}</li>`).join("")}</ul>`:""}</div></article>`);
        const ownershipNotice = !row.account_id ? `<aside class="temporary-portfolio-notice"><div><strong>Save your Digital CV permanently</strong><p>Please sign up or sign in to save this portfolio to My Portfolios. This temporary link will be deleted after 7 days if you do not create an account.</p></div><a href="/?claim=${encodeURIComponent(row.slug)}">Back to Folio — Sign Up / Sign In</a></aside>` : "";
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#101613"><meta name="description" content="${esc(metaDescription)}"><link rel="canonical" href="${env.PUBLIC_BASE_URL}/${row.slug}"><link rel="icon" type="image/svg+xml" href="${env.PUBLIC_BASE_URL}/avatar/${row.slug}.svg"><link rel="apple-touch-icon" href="${env.PUBLIC_BASE_URL}/avatar/${row.slug}.jpg"><meta property="og:type" content="profile"><meta property="og:site_name" content="Folio by GomoGie"><meta property="og:title" content="${title} — Folio"><meta property="og:description" content="${esc(metaDescription)}"><meta property="og:url" content="${env.PUBLIC_BASE_URL}/${row.slug}"><meta property="og:image" content="${esc(socialImage)}"><meta property="og:image:alt" content="${title} — Folio portfolio"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title} — Folio"><meta name="twitter:description" content="${esc(metaDescription)}"><meta name="twitter:image" content="${esc(socialImage)}"><title>${title} — Folio</title><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Manrope:wght@400;500;600;700;800&display=swap" rel="stylesheet"><style>
        :root{--bg:#101613;--panel:#18211c;--paper:#f1f0e9;--ink:#17231c;--muted:#a9b2a9;--lime:#c6f36b;--line:#ffffff20}*{box-sizing:border-box}html{width:100%;max-width:100%;overflow-x:clip;scroll-behavior:smooth;scroll-padding-top:90px}body{width:100%;max-width:100%;min-width:0;margin:0;overflow-x:clip;background:var(--bg);color:#f5f5ee;font:16px/1.65 Manrope,Arial,sans-serif}a{color:inherit;text-decoration:none}.shell{width:100%;max-width:1440px;min-width:0;margin:0 auto;padding:0 clamp(20px,6vw,88px)}.topbar{height:82px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line);position:sticky;top:0;background:#101613eF;backdrop-filter:blur(18px);z-index:10}.brand{font-size:21px;font-weight:800;letter-spacing:-1.2px}.brand em{font-style:normal;color:var(--lime)}.brand small{font:10px "DM Mono",monospace;color:#9ca89c;letter-spacing:1px;margin-left:8px}.navlinks{display:flex;gap:clamp(14px,2.5vw,34px);font:10px "DM Mono",monospace;letter-spacing:1px;color:#c1c9c0;text-transform:uppercase}.navlinks a:hover{color:var(--lime)}.menu-cta{border:1px solid #c6f36b80;border-radius:99px;padding:10px 17px;color:var(--lime);font-size:11px}.share-actions{display:flex;align-items:center;gap:8px;flex:0 0 auto}.share-actions button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:40px;padding:9px 13px;border:1px solid #c6f36b80;border-radius:99px;background:transparent;color:var(--lime);font:600 11px Manrope,Arial,sans-serif;white-space:nowrap;cursor:pointer}.share-actions button:active{background:#c6f36b20}.share-actions button svg{width:15px;height:15px}@media(max-width:760px){.topbar{height:68px;gap:8px}.share-actions{gap:6px}.share-actions button{min-height:38px;padding:8px 10px;font-size:10px}.share-actions button span{display:inline}}.hero{width:100%;min-width:0;min-height:690px;padding:clamp(72px,12vw,160px) 0 100px;display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,.65fr);align-items:center;gap:40px;position:relative;overflow:hidden}.hero>div{min-width:0}.hero:after{content:"";position:absolute;width:560px;height:560px;right:-100px;top:60px;border-radius:50%;background:radial-gradient(circle,#c6f36b24 0%,#76b7a111 35%,transparent 70%);filter:blur(8px);pointer-events:none}.eyebrow{font:10px "DM Mono",monospace;letter-spacing:2px;text-transform:uppercase;color:var(--lime)}.hero h1{font-size:clamp(54px,9vw,132px);line-height:.94;letter-spacing:-.085em;margin:26px 0 30px;max-width:100%;min-width:0;overflow-wrap:anywhere;position:relative;z-index:1}.hero h1 span{color:var(--lime);font-family:Georgia,serif;font-style:italic;font-weight:400;letter-spacing:-.075em}.hero-role{font-size:clamp(18px,2.1vw,25px);line-height:1.35;color:var(--lime);font-weight:600;margin:-8px 0 18px;max-width:690px}.hero-lead{font-size:clamp(16px,1.6vw,20px);line-height:1.7;color:#c4ccc3;max-width:690px}.hero-meta{display:flex;flex-wrap:wrap;gap:12px 26px;margin-top:34px;color:#9ca89c;font:10px "DM Mono",monospace;letter-spacing:1px;text-transform:uppercase}.hero-mark{width:min(31vw,340px);aspect-ratio:1;border:1px solid #c6f36b55;border-radius:50%;display:grid;place-items:center;position:relative;z-index:1;background:radial-gradient(circle at 35% 30%,#c6f36b22,transparent 65%);box-shadow:inset 0 0 80px #c6f36b0b,0 0 90px #c6f36b0b}.hero-mark:before,.hero-mark:after{content:"";position:absolute;inset:13%;border:1px solid #c6f36b35;border-radius:50%;transform:rotate(35deg) scaleX(.55)}.hero-mark:after{transform:rotate(-35deg) scaleX(.55)}.hero-mark b{font-size:clamp(76px,12vw,150px);letter-spacing:-.1em;color:var(--lime);font-weight:600}.profile-photo{width:100%;height:100%;object-fit:cover;border-radius:50%;position:absolute;inset:0;border:5px solid #c6f36b66}.scroll-note{position:absolute;bottom:30px;left:0;color:#7f8a80;font:9px "DM Mono",monospace;letter-spacing:2px}.stats{display:grid;grid-template-columns:repeat(3,1fr);border-top:1px solid var(--line);border-bottom:1px solid var(--line);padding:28px 0;margin-bottom:120px}.stat{padding:0 24px;border-right:1px solid var(--line)}.stat:first-child{padding-left:0}.stat:last-child{border:0}.stat strong{font-size:clamp(30px,4vw,54px);letter-spacing:-.07em;color:var(--lime)}.stat span{display:block;color:#9ba79c;font:10px "DM Mono",monospace;letter-spacing:1.5px;text-transform:uppercase;margin-top:5px}.section{padding:40px 0 125px}.section-head{display:flex;justify-content:space-between;align-items:end;gap:20px;margin-bottom:48px}.section-head h2{font-size:clamp(38px,6vw,76px);line-height:1;letter-spacing:-.075em;margin:12px 0 0}.section-head p{max-width:330px;color:#9ca89c;font-size:13px}.work-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}.work-card{background:var(--panel);border:1px solid var(--line);border-radius:5px;overflow:hidden;transition:transform .35s,border-color .35s}.work-card:hover{transform:translateY(-7px);border-color:#c6f36b77}.work-art{height:260px;padding:24px;display:flex;flex-direction:column;justify-content:space-between;position:relative;overflow:hidden;background:radial-gradient(circle at 70% 25%,#c6f36b44,transparent 40%),linear-gradient(135deg,#23352b,#111a16)}.work-art:after{content:"";position:absolute;width:230px;height:230px;border:1px solid #ffffff35;border-radius:50%;right:-45px;bottom:-130px;box-shadow:0 0 0 28px #ffffff08,0 0 0 58px #ffffff06}.art-1{background:radial-gradient(circle at 20% 20%,#b8a1ff55,transparent 40%),linear-gradient(135deg,#29243a,#15151e)}.art-2{background:radial-gradient(circle at 80% 25%,#79d9e455,transparent 40%),linear-gradient(135deg,#17343a,#111a20)}.art-3{background:radial-gradient(circle at 25% 80%,#ffb77a44,transparent 40%),linear-gradient(135deg,#3a2a21,#171716)}.work-art>span,.work-art>i{font:10px "DM Mono",monospace;letter-spacing:2px;color:var(--lime);font-style:normal;z-index:1}.work-art>b{font-size:clamp(24px,3vw,40px);line-height:1.1;letter-spacing:-.05em;max-width:75%;z-index:1}.work-copy{padding:25px;display:flex;justify-content:space-between;gap:24px}.work-copy h3{font-size:18px;margin:8px 0 0;line-height:1.3}.work-copy p{font-size:12px;color:#9ca89c;max-width:230px;margin:0}.career-list{border-top:1px solid var(--line)}.career-row{display:grid;grid-template-columns:100px 1fr;gap:30px;padding:34px 0;border-bottom:1px solid var(--line)}.career-index{font:12px "DM Mono",monospace;color:var(--lime)}.career-date{font:10px "DM Mono",monospace;color:#94a095;letter-spacing:1px}.career-main h3{font-size:clamp(22px,3vw,34px);letter-spacing:-.04em;margin:8px 0 0}.career-company{color:var(--lime);font-size:13px}.career-main p{color:#aeb8ae;max-width:760px;font-size:14px;margin:14px 0 0}.career-points{color:#aeb8ae;max-width:760px;font-size:14px;margin:14px 0 0;padding-left:20px}.career-points li{padding:0 0 8px 4px}.career-points li::marker{color:var(--lime)}.skill-cloud{display:flex;flex-wrap:wrap;gap:10px}.skill-cloud span{border:1px solid #ffffff35;border-radius:99px;padding:12px 18px;color:#dce4da;font-size:12px;transition:.25s}.skill-cloud span:hover{background:var(--lime);color:var(--ink);border-color:var(--lime)}.edu-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}.edu{background:var(--panel);border:1px solid var(--line);padding:20px;color:#d9e1d8;font-size:13px}.contact-panel{background:var(--lime);color:var(--ink);padding:clamp(32px,7vw,82px);border-radius:5px;display:flex;align-items:end;justify-content:space-between;gap:28px}.contact-panel h2{font-size:clamp(42px,7vw,90px);line-height:.95;letter-spacing:-.08em;margin:20px 0 0;max-width:700px}.contact-panel p{max-width:330px;font-size:14px}.contact-links{display:flex;gap:10px;flex-wrap:wrap;margin-top:24px}.contact-links a{border:1px solid #17231c66;border-radius:99px;padding:10px 16px;font-size:12px}.temporary-portfolio-notice{margin:24px 0;padding:18px 20px;border:1px solid #dce5d4;border-left:4px solid #91ad68;border-radius:10px;background:#f5f8f1;color:#25372a;display:flex;align-items:center;justify-content:space-between;gap:18px;flex-wrap:wrap}.temporary-portfolio-notice p{margin:5px 0 0;font-size:13px;line-height:1.55}.temporary-portfolio-notice a{display:inline-flex;padding:11px 15px;border-radius:7px;background:#203648;color:#fff;font-size:12px;font-weight:700;white-space:nowrap}@media(max-width:650px){.temporary-portfolio-notice{padding:15px;display:block}.temporary-portfolio-notice a{margin-top:12px;white-space:normal}}.footer{padding:30px 0 45px;display:flex;justify-content:space-between;gap:15px;flex-wrap:wrap;color:#89958a;font:9px "DM Mono",monospace;letter-spacing:1.5px}.reveal{animation:rise .8s both}@keyframes rise{from{opacity:0;transform:translateY(22px)}to{opacity:1;transform:translateY(0)}}@media(max-width:760px){.shell{width:100%;max-width:100%;padding:0 20px}.topbar{width:100%;min-width:0;height:68px;gap:12px}.brand{min-width:0;white-space:nowrap}.brand small{font-size:8px;letter-spacing:1px;margin-left:5px}.menu-cta{flex:0 0 auto;padding:9px 12px;white-space:nowrap}.navlinks{display:none}.hero{width:100%;min-width:0;min-height:0;grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto;gap:26px;padding:54px 0 82px;overflow:hidden}.hero>div:first-child{grid-row:2;min-width:0;width:100%}.hero-mark{grid-row:1;width:min(58vw,230px);max-width:100%;justify-self:center;align-self:center;margin:0}.profile-photo{object-fit:cover;object-position:center 35%}.hero h1{width:100%;max-width:100%;font-size:clamp(40px,11.5vw,76px);line-height:.98;margin:18px 0 22px;overflow-wrap:anywhere;word-break:normal}.hero-role,.hero-lead{width:100%;max-width:100%;overflow-wrap:anywhere}.hero-lead{font-size:16px}.hero-meta{margin-top:22px}.stats{width:100%;grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:70px}.stat{min-width:0;padding:0 8px}.stat strong{font-size:32px}.stat span{font-size:8px;overflow-wrap:anywhere}.section{width:100%;min-width:0;padding-bottom:80px}.section-head{display:block;margin-bottom:30px}.section-head p{margin-top:18px}.work-grid{grid-template-columns:minmax(0,1fr)}.work-art{height:220px}.work-copy{display:block}.work-copy p{margin-top:12px;max-width:none}.career-row{grid-template-columns:38px minmax(0,1fr);gap:12px;padding:25px 0}.career-main{min-width:0;overflow-wrap:anywhere}.career-date,.career-company{overflow-wrap:anywhere}.edu-grid{grid-template-columns:minmax(0,1fr)}.contact-panel{width:100%;min-width:0;display:block;overflow-wrap:anywhere}.contact-panel p{margin-top:24px}.scroll-note{bottom:18px}}@media(max-width:380px){.shell{padding-left:16px;padding-right:16px}.brand{font-size:18px}.brand small{font-size:7px}.menu-cta{font-size:10px;padding:8px 10px}.hero h1{font-size:clamp(38px,11vw,52px)}.career-row{grid-template-columns:30px minmax(0,1fr);gap:10px}}@media(prefers-reduced-motion:reduce){*,*:before,*:after{scroll-behavior:auto!important;animation:none!important;transition:none!important}}

        /* Distinct published portfolio design variants. */
        .template-executive{--bg:#f3f0e8;--panel:#e9e3d7;--ink:#172638;--lime:#b58a45;--line:#17263824;background:#f3f0e8;color:#172638;font-family:Georgia,"Times New Roman",serif}.template-executive .topbar{background:#f3f0e8eF;color:#172638;border-color:#d6cbbb}.template-executive .brand,.template-executive .navlinks{color:#172638}.template-executive .brand em,.template-executive .eyebrow,.template-executive .career-index,.template-executive .career-company{color:#9b7843}.template-executive .hero h1,.template-executive .section-head h2,.template-executive .contact-panel h2{font-family:Georgia,"Times New Roman",serif;font-weight:500;letter-spacing:-.055em}.template-executive .hero-role{color:#9b7843}.template-executive .hero-lead,.template-executive .section-head p,.template-executive .career-points{color:#64665f}.template-executive .hero-mark{border-radius:8px;border-color:#b58a45;background:#e5ddcf;box-shadow:12px 12px 0 #b58a4526}.template-executive .profile-photo{border-radius:5px;border:0}.template-executive .stats,.template-executive .career-list,.template-executive .career-row{border-color:#d6cbbb}.template-executive .stat strong{color:#172638}.template-executive .stat span{color:#777268}.template-executive .work-card,.template-executive .edu{background:#e9e3d7;border-color:#d6cbbb;color:#172638}.template-executive .work-art{background:linear-gradient(135deg,#28394c,#526174)}.template-executive .work-art.art-1{background:linear-gradient(135deg,#8d7759,#c3a878)}.template-executive .work-art.art-2{background:linear-gradient(135deg,#394c48,#7e958a)}.template-executive .work-art.art-3{background:linear-gradient(135deg,#594d59,#9b8291)}.template-executive .work-copy p{color:#64665f}.template-executive .contact-panel{background:#172638;color:#f3f0e8}.template-executive .contact-panel .eyebrow{color:#d5b77f!important}.template-executive .contact-links a{border-color:#d5b77f}.template-executive .footer{color:#777268}
        .template-creative{--bg:#211329;--panel:#33203e;--ink:#211329;--lime:#ff967e;--line:#ffffff26;background:radial-gradient(circle at 85% 10%,#ff967e1c,transparent 30%),#211329;color:#fff4ef}.template-creative .topbar{background:#211329eF}.template-creative .brand em,.template-creative .eyebrow,.template-creative .career-index,.template-creative .career-company{color:#ff967e}.template-creative .hero h1,.template-creative .section-head h2,.template-creative .contact-panel h2{font-size:clamp(44px,7vw,94px);letter-spacing:-.09em}.template-creative .hero h1{transform:rotate(-2deg);transform-origin:left center}.template-creative .hero-role{color:#ffb09c}.template-creative .hero-mark{border-radius:38% 62% 55% 45%/45% 38% 62% 55%;border:5px solid #ff967e;background:#56345d;transform:rotate(4deg)}.template-creative .profile-photo{border:0;border-radius:inherit}.template-creative .work-card{border-radius:18px;background:#33203e;border-color:#ffffff22}.template-creative .work-art{height:290px;background:linear-gradient(135deg,#ec806d,#7d4b91)}.template-creative .work-art.art-1{background:linear-gradient(135deg,#4e8d9b,#31234c)}.template-creative .work-art.art-2{background:linear-gradient(135deg,#c58c45,#7f405d)}.template-creative .work-art.art-3{background:linear-gradient(135deg,#5a9c75,#354a76)}.template-creative .career-row{border-color:#ffffff24}.template-creative .contact-panel{border-radius:24px;background:#ff967e;color:#211329}.template-creative .contact-panel .eyebrow{color:#5c3046!important}.template-creative .contact-links a{border-color:#5c3046}.template-creative .footer{color:#c2aabd}
        .template-developer{--bg:#071a24;--panel:#0d2935;--ink:#071a24;--lime:#55e2d0;--line:#55e2d033;background-color:#071a24;background-image:linear-gradient(#55e2d00a 1px,transparent 1px),linear-gradient(90deg,#55e2d00a 1px,transparent 1px);background-size:26px 26px;color:#e2f5f3;font-family:"DM Mono",monospace}.template-developer .topbar{background:#071a24eF}.template-developer .brand em,.template-developer .eyebrow,.template-developer .career-index,.template-developer .career-company{color:#55e2d0}.template-developer .hero h1,.template-developer .section-head h2,.template-developer .contact-panel h2{font-family:Manrope,Arial,sans-serif;letter-spacing:-.07em}.template-developer .hero h1:before{content:"$ whoami";display:block;font:11px "DM Mono",monospace;color:#55e2d0;letter-spacing:1px;margin-bottom:18px}.template-developer .hero-role{color:#55e2d0}.template-developer .hero-mark{border-radius:18px;border:1px solid #55e2d0;background:#0d2935;box-shadow:10px 10px 0 #55e2d018}.template-developer .profile-photo{border:0;border-radius:15px}.template-developer .stats,.template-developer .stat,.template-developer .work-card,.template-developer .edu{border-color:#55e2d044}.template-developer .stat strong{color:#55e2d0}.template-developer .work-art{background:linear-gradient(135deg,#0e4653,#102c3d)}.template-developer .work-art.art-1{background:linear-gradient(135deg,#164f49,#102c3d)}.template-developer .work-art.art-2{background:linear-gradient(135deg,#24527b,#102c3d)}.template-developer .work-art.art-3{background:linear-gradient(135deg,#414b69,#102c3d)}.template-developer .contact-panel{background:#55e2d0;color:#071a24}.template-developer .contact-panel .eyebrow{color:#0d5260!important}.template-developer .contact-links a{border-color:#0d5260}
        .template-professional{--bg:#101613;--panel:#18211c;--ink:#17231c;--lime:#c6f36b;--line:#ffffff20;background:#101613;color:#f5f5ee}
        @media(max-width:760px){.template-executive .hero,.template-creative .hero,.template-developer .hero{grid-template-columns:minmax(0,1fr)}.template-creative .hero h1{transform:none}}
        </style></head><body><div class="shell template-${templateId}"><header class="topbar"><a class="brand" href="/" aria-label="Folio homepage"><em>f.</em> folio<small>BY GOMOGIE</small></a><nav class="navlinks"><a href="#work">Work</a><a href="#career">Experience</a><a href="#expertise">Expertise</a><a href="#contact">Contact</a></nav><div class="share-actions"><button type="button" id="folio-share" aria-label="Share Digital CV"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 10.5 6.8-4M8.6 13.5l6.8 4"/></svg><span>Share</span></button><button type="button" id="folio-copy" aria-label="Copy Digital CV link"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg><span id="folio-copy-label">Copy link</span></button></div></header>
        <main>${ownershipNotice}<section class="hero"><div class="reveal"><div class="eyebrow">PROFESSIONAL PROFILE / </div><h1>${title}</h1>${heroHeadline?`<p class="hero-role">${esc(heroHeadline)}</p>`:""}${data.summary?`<p class="hero-lead">${esc(data.summary)}</p>`:""}${data.location?`<div class="hero-meta"><span>✳ ${esc(data.location)}</span></div>`:""}</div><div class="hero-mark reveal">${data.photoUrl?`<img class="profile-photo" src="${esc(data.photoUrl)}" alt="${title}">`:`<b>${esc(initials)}</b>`}</div><div class="scroll-note">SCROLL TO EXPLORE ↓</div></section>
        ${experience.length||projects.length||skills.length?`<div class="stats">${experience.length?`<div class="stat"><strong>${experience.length.toString().padStart(2,"0")}</strong><span>Career chapters</span></div>`:""}${projects.length?`<div class="stat"><strong>${projects.length.toString().padStart(2,"0")}</strong><span>Selected projects</span></div>`:""}${skills.length?`<div class="stat"><strong>${skills.length.toString().padStart(2,"0")}</strong><span>Areas of expertise</span></div>`:""}</div>`:""}
        ${projects.length?`<section class="section" id="work"><div class="section-head"><div><div class="eyebrow">01 / SELECTED WORK</div><h2>Ideas into<br>impact.</h2></div><p>A selection of projects and contributions that reflect the work, thinking and experience behind this journey.</p></div><div class="work-grid">${projectMarkup}</div></section>`:""}
        ${experience.length?`<section class="section" id="career"><div class="section-head"><div><div class="eyebrow">02 / THE JOURNEY</div><h2>Experience<br>that moves.</h2></div><p>Professional milestones, roles and the people and teams behind the work.</p></div><div class="career-list">${careerMarkup}</div></section>`:""}
        ${skills.length?`<section class="section" id="expertise"><div class="section-head"><div><div class="eyebrow">03 / EXPERTISE</div><h2>What I bring<br>to the table.</h2></div></div><div class="skill-cloud">${list(skills,x=>`<span>${esc(x)}</span>`)}</div></section>`:""}
        ${education.length?`<section class="section"><div class="section-head"><div><div class="eyebrow">04 / BACKGROUND</div><h2>Learning never<br>stands still.</h2></div></div><div class="edu-grid">${list(education,x=>`<div class="edu">${esc(x)}</div>`)}</div></section>`:""}
        ${courses.length?`<section class="section"><div class="section-head"><div><div class="eyebrow">05 / PROFESSIONAL DEVELOPMENT</div><h2>Always learning.</h2></div></div><div class="skill-cloud">${list(courses,x=>`<span>${esc(x)}</span>`)}</div></section>`:""}
        <section class="section" id="contact"><div class="contact-panel"><div><div class="eyebrow" style="color:#243c26">HAVE A PROJECT / AN OPPORTUNITY?</div><h2>Let's make<br>what's next.</h2><div class="contact-links">${data.email?`<a href="mailto:${esc(data.email)}">Email ↗</a>`:""}${data.phone?`<a href="tel:${esc(data.phone.replace(/[^+\d]/g,""))}">Call ↗</a>`:""}${data.linkedin?`<a href="https://${esc(data.linkedin.replace(/^https?:\/\//,""))}" target="_blank" rel="noopener">LinkedIn ↗</a>`:""}${data.website?`<a href="https://${esc(data.website.replace(/^https?:\/\//,""))}" target="_blank" rel="noopener">Website ↗</a>`:""}</div></div><p>Open to meaningful conversations, new collaborations and opportunities to create something valuable.</p></div></section></main><footer class="footer"><span>© ${new Date().getFullYear()} ${title}</span><span>CRAFTED WITH FOLIO BY GOMOGIE</span><a href="#top">BACK TO TOP ↑</a></footer></div><script>(function(){const url=window.location.href;const copy=async()=>{try{await navigator.clipboard.writeText(url)}catch(e){const input=document.createElement("textarea");input.value=url;input.style.position="fixed";input.style.opacity="0";document.body.appendChild(input);input.select();document.execCommand("copy");input.remove()}const label=document.getElementById("folio-copy-label");if(label){label.textContent="Copied!";setTimeout(()=>label.textContent="Copy link",2200)}};document.getElementById("folio-copy")?.addEventListener("click",copy);document.getElementById("folio-share")?.addEventListener("click",async()=>{if(navigator.share){try{await navigator.share({title:document.title,text:"View my professional Digital CV",url});return}catch(e){if(e&&e.name==="AbortError")return}}await copy()})})();</script></div></body></html>`;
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
  ,
  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
    await env.DB.prepare("DELETE FROM portfolios WHERE account_id IS NULL AND created_at <= datetime('now','-7 days')").run();
  }
};
