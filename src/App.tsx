import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, Copy, Download, ExternalLink, Globe2, LoaderCircle, Pencil, Share2, Sparkles, UploadCloud, Menu, X, Trash2, MoreHorizontal } from "lucide-react";
import { extractCVName, extractCVPhoto, parseCV, readCV } from "./parser";
import type { Portfolio } from "./types";
import { createPortfolioPdf } from "./pdf-export";

const templates: {id: Portfolio["template"];name:string;desc:string}[] = [
  {id:"executive",name:"Executive",desc:"Confident, editorial and leadership-focused"},
  {id:"creative",name:"Creative",desc:"Expressive layouts for visual professionals"},
  {id:"developer",name:"Developer",desc:"Structured, technical and modern"},
  {id:"professional",name:"Professional",desc:"Clean and versatile for every career"}
];

async function buildSocialPreview(name:string,headline:string,photoUrl:string):Promise<string> {
  await Promise.all([document.fonts.load("700 40px 'DM Sans'"),document.fonts.load("500 22px 'DM Sans'"),document.fonts.load("400 20px 'DM Sans'")]);
  const canvas=document.createElement("canvas"); canvas.width=1200; canvas.height=630;
  const ctx=canvas.getContext("2d"); if(!ctx) throw new Error("Unable to prepare the share preview image.");
  // Contemporary editorial layout: quiet navy, warm ivory, restrained champagne accent.
  const bg=ctx.createLinearGradient(0,0,1200,500); bg.addColorStop(0,"#111c2b"); bg.addColorStop(1,"#1c2c3e");
  ctx.fillStyle=bg; ctx.fillRect(0,0,1200,500);
  ctx.fillStyle="rgba(255,255,255,.035)"; ctx.fillRect(790,0,410,500);
  ctx.strokeStyle="rgba(221,190,126,.22)"; ctx.lineWidth=1;
  for(let x=820;x<1200;x+=76){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,500);ctx.stroke();}
  // Original website logo lockup.
  ctx.fillStyle="#c8f06a"; ctx.beginPath(); ctx.roundRect(72,46,52,52,10); ctx.fill();
  ctx.fillStyle="#172638"; ctx.font="700 40px Georgia"; ctx.fillText("f.",82,85);
  ctx.fillStyle="#f7f7f4"; ctx.font="700 36px 'DM Sans',Arial,sans-serif"; ctx.fillText("folio",140,84);
  ctx.fillStyle="#b8c1c9"; ctx.font="500 16px 'DM Sans',Arial,sans-serif"; ctx.fillText("by GomoGie",265,82);
  ctx.fillStyle="#c8d0d8"; ctx.font="500 16px 'DM Sans',Arial,sans-serif"; ctx.fillText("PROFESSIONAL PORTFOLIO",940,78);
  ctx.strokeStyle="rgba(255,255,255,.16)"; ctx.beginPath(); ctx.moveTo(72,122); ctx.lineTo(1128,122); ctx.stroke();
  // Portrait is deliberately separated from the text column.
  const cx=930,cy=300,r=166;
  if(photoUrl){
    const img=new Image(); img.src=photoUrl;
    await new Promise<void>((resolve,reject)=>{img.onload=()=>resolve();img.onerror=()=>reject(new Error("The profile photo could not be prepared for the share preview."));});
    ctx.save(); ctx.beginPath(); ctx.arc(cx,cy,r,0,Math.PI*2); ctx.clip();
    const scale=Math.max((r*2)/img.width,(r*2)/img.height),w=img.width*scale,h=img.height*scale;
    ctx.drawImage(img,cx-w/2,cy-h/2,w,h); ctx.restore();
  } else {
    ctx.fillStyle="#34465a"; ctx.beginPath(); ctx.arc(cx,cy,r,0,Math.PI*2); ctx.fill();
    ctx.fillStyle="#e5c77d"; ctx.font="700 86px 'DM Sans',Arial"; ctx.textAlign="center"; ctx.fillText(name.trim().split(/\s+/).map(x=>x[0]).slice(0,2).join("").toUpperCase(),cx,cy+28); ctx.textAlign="left";
  }
  ctx.strokeStyle="#dfc28a"; ctx.lineWidth=5; ctx.beginPath(); ctx.arc(cx,cy,r+2,0,Math.PI*2); ctx.stroke();
  // Label and name, strictly constrained to the left column.
  ctx.fillStyle="#dfc28a"; ctx.font="700 15px 'DM Sans',Arial,sans-serif"; ctx.fillText("PROFESSIONAL PROFILE",72,184);
  const nameWords=name.trim().split(/\s+/); let nameSize=47; const nameWidth=660;
  let nameLines:string[]=[]; 
  while(nameSize>=34){
    ctx.font="700 "+nameSize+"px 'DM Sans',Arial,sans-serif"; nameLines=[]; let line="";
    for(const word of nameWords){const next=line?line+" "+word:word;if(ctx.measureText(next).width>nameWidth&&line){nameLines.push(line);line=word;}else line=next;}
    if(line)nameLines.push(line);
    if(nameLines.length<=2)break;
    nameSize-=2;
  }
  ctx.fillStyle="#fbfbf8"; ctx.font="700 "+nameSize+"px 'DM Sans',Arial,sans-serif";
  let y=252; for(const part of nameLines.slice(0,2)){ctx.fillText(part,72,y);y+=nameSize+8;}
  // Role is plain editorial text, wrapped to two lines; never placed in a clipping pill.
  const role=(headline||"Professional Portfolio").replace(/^[•●▪◦‣*\s]+/,"").replace(/\s+/g," ").trim();
  let roleSize=23; const roleWidth=650; let roleLines:string[]=[];
  while(roleSize>=17){
    ctx.font="600 "+roleSize+"px 'DM Sans',Arial,sans-serif"; roleLines=[]; let line="";
    for(const word of role.split(" ")){const next=line?line+" "+word:word;if(ctx.measureText(next).width>roleWidth&&line){roleLines.push(line);line=word;}else line=next;}
    if(line)roleLines.push(line);
    if(roleLines.length<=2)break;
    roleSize-=1;
  }
  if(roleLines.length>2){roleLines=roleLines.slice(0,2);let last=roleLines[1];while(ctx.measureText(last+"…").width>roleWidth&&last.includes(" "))last=last.slice(0,last.lastIndexOf(" "));roleLines[1]=last+"…";}
  ctx.fillStyle="#dfc28a"; ctx.font="600 "+roleSize+"px 'DM Sans',Arial,sans-serif";
  let ry=Math.min(390,y+30); for(const part of roleLines){ctx.fillText(part,74,ry);ry+=roleSize+10;}
  ctx.fillStyle="#aeb9c4"; ctx.font="500 16px 'DM Sans',Arial,sans-serif"; ctx.fillText("EXPERIENCE     EXPERTISE     CAREER HIGHLIGHTS",74,458);
  // Clean ivory footer strip.
  ctx.fillStyle="#f5f3ee"; ctx.fillRect(0,500,1200,130);
  ctx.fillStyle="#182333"; ctx.font="700 27px 'DM Sans',Arial,sans-serif";
  const title=name.trim()+" — Folio"; ctx.fillText(title.length>58?title.slice(0,55)+"…":title,54,545);
  ctx.fillStyle="#65707a"; ctx.font="500 19px 'DM Sans',Arial,sans-serif";
  ctx.fillText("folio.hellogomogie.com",54,590);
  ctx.fillStyle="#b38d4e"; ctx.fillRect(1110,530,3,64);
  return canvas.toDataURL("image/jpeg",.93);
}

export default function App() {
  const [portfolio,setPortfolio]=useState<Portfolio|null>(null);
  const [busy,setBusy]=useState(false);
  const [pendingPdfFile,setPendingPdfFile]=useState<File|null>(null);
  const [message,setMessage]=useState("Upload your CV to create your portfolio.");
  const [fileName,setFileName]=useState("");
  const [template,setTemplate]=useState<Portfolio["template"]>("executive");
  const [published,setPublished]=useState(false);
  const [editing,setEditing]=useState(false);
  const [name,setName]=useState("");
  const [headline,setHeadline]=useState("");
  const [summary,setSummary]=useState("");
  const [photoUrl,setPhotoUrl]=useState("");
  const publicSlug=location.pathname.split("/").filter(Boolean)[0] || "";
  const publicRoute=Boolean(publicSlug);
  const [publicLoading,setPublicLoading]=useState(publicRoute);
  const [publicNotFound,setPublicNotFound]=useState(false);
  const [account,setAccount]=useState<{id:string;fullName:string;email:string;phone:string}|null>(null);
  const [premium,setPremium]=useState(false);
  const [premiumExpiresAt,setPremiumExpiresAt]=useState<string|null>(null);
  const [accountLoading,setAccountLoading]=useState(true);
  const [authMode,setAuthMode]=useState<"login"|"register"|"forgot"|null>(null);
  const [resetToken,setResetToken]=useState(new URLSearchParams(location.search).get("reset")||"");
  const [resetPassword,setResetPassword]=useState("");
  const [resetConfirm,setResetConfirm]=useState("");
  const [resetBusy,setResetBusy]=useState(false);
  const [authName,setAuthName]=useState("");
  const [authEmail,setAuthEmail]=useState("");
  const [authPhone,setAuthPhone]=useState("");
  const [authPassword,setAuthPassword]=useState("");
  const [authBusy,setAuthBusy]=useState(false);
  const [authFeedback,setAuthFeedback]=useState("");
  const [showPremium,setShowPremium]=useState(false);
  const [subscriptionIntent,setSubscriptionIntent]=useState<"edit"|"pdf"|"update"|null>(null);
  const [pendingPublish,setPendingPublish]=useState(false);
  const [autoPublishAfterUpload,setAutoPublishAfterUpload]=useState(false);
  const [billingBusy,setBillingBusy]=useState(false);
  const [billingError,setBillingError]=useState("");
  const [billingPhone,setBillingPhone]=useState("");
  const [selectedGateway,setSelectedGateway]=useState<"toyyibpay"|"paypal">("toyyibpay");
  const [billingCountry,setBillingCountry]=useState<string|null>(null);
  const [billingAmount,setBillingAmount]=useState("9.90");
  const [billingCurrency,setBillingCurrency]=useState("MYR");
  useEffect(()=>{let active=true;fetch("/api/billing/options",{credentials:"same-origin",headers:{"Accept":"application/json"}}).then(r=>r.json()).then((data:any)=>{if(!active)return;const country=String(data.country||"").toUpperCase();setBillingCountry(country||"XX");setSelectedGateway(country==="MY"?"toyyibpay":"paypal");setBillingAmount(String(data.amount||"9.90"));setBillingCurrency(String(data.currency||(country==="MY"?"MYR":"USD")));}).catch(()=>{if(active)setBillingCountry("XX");});return()=>{active=false;};},[]);
  const [myPortfolios,setMyPortfolios]=useState<Array<{slug:string;name:string;updatedAt:string;content:Portfolio}>>([]);
  const [portfoliosLoading,setPortfoliosLoading]=useState(false);
  const [portfoliosError,setPortfoliosError]=useState("");
  const [mobileNavOpen,setMobileNavOpen]=useState(false);
  const [deletingSlug,setDeletingSlug]=useState<string|null>(null);
  const [portfolioMenuSlug,setPortfolioMenuSlug]=useState<string|null>(null);

  function scrollToElement(id:string,block:ScrollLogicalPosition="start") {
    window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>{
      const target=document.getElementById(id);
      if(!target)return;
      const behavior:ScrollBehavior=window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth";
      target.scrollIntoView({behavior,block,inline:"nearest"});
    }));
  }
  function focusEditorItem(kind:"experience"|"project",index:number) {
    window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>{
      const items=Array.from(document.querySelectorAll<HTMLElement>(`[data-editor-item="${kind}"]`));
      const item=items.length?items[Math.min(index,items.length-1)]:null;
      const target=item?.querySelector<HTMLElement>("input, textarea")||document.querySelector<HTMLElement>(`[data-editor-add="${kind}"]`);
      if(!target)return;
      target.focus({preventScroll:true});
      const behavior:ScrollBehavior=window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth";
      (item||target).scrollIntoView({behavior,block:"center",inline:"nearest"});
    }));
  }
  const selected=useMemo(()=>templates.find(t=>t.id===template)!,[template]);
  // Single source of truth for editor preview, published Digital CV and PDF export.
  const currentPortfolio=useMemo<Portfolio|null>(()=>portfolio?{...portfolio,name,headline,summary,photoUrl,template}:null,[portfolio,name,headline,summary,photoUrl,template]);
  useEffect(()=>{fetch("/api/auth/me").then(r=>r.json()).then((data:any)=>{setAccount(data.account||null);setBillingPhone(data.account?.phone||"");const paymentCallback=["return","pending","success"].includes(new URLSearchParams(location.search).get("payment")||"");if(!paymentCallback){setPremium(Boolean(data.premium));setPremiumExpiresAt(data.subscription?.expires_at||null);}if(data.account){try{const raw=sessionStorage.getItem("folio_pending_publish");if(raw){const draft=JSON.parse(raw) as {portfolio:Portfolio;name:string;headline:string;summary:string;photoUrl:string;template:Portfolio["template"]};setPortfolio(draft.portfolio);setName(draft.name);setHeadline(draft.headline);setSummary(draft.summary);setPhotoUrl(draft.photoUrl);setTemplate(draft.template);setPendingPublish(true);setMessage("Signed in. Restoring your portfolio preview…");}}catch{sessionStorage.removeItem("folio_pending_publish");}}}).catch(()=>{}).finally(()=>setAccountLoading(false));},[]);
  useEffect(()=>{
    const params=new URLSearchParams(location.search);
    const paymentState=params.get("payment");
    if(!paymentState||!["return","pending","success"].includes(paymentState))return;
    let cancelled=false;
    let attempts=0;
    let timer:number|undefined;
    const refresh=async()=>{
      attempts++;
      try{
        if(paymentState!=="success"){
          await fetch("/api/billing/reconcile",{method:"GET",credentials:"same-origin",headers:{"Accept":"application/json"}});
        }
        const response=await fetch("/api/auth/me",{credentials:"same-origin",headers:{"Accept":"application/json"}});
        const data:any=await response.json();
        if(cancelled)return;
        setAccount(data.account||null);
        setBillingPhone(data.account?.phone||"");
        setPremium(Boolean(data.premium));setPremiumExpiresAt(data.subscription?.expires_at||null);
        if(data.premium){
          setMessage("Payment confirmed. Folio Premium is active for 30 days.");
          history.replaceState(null,"",location.pathname);
          return;
        }
        if(attempts<8){timer=window.setTimeout(refresh,2500);return;}
        setMessage("Your payment is being verified. Please do not pay again; refresh this page shortly.");
      }catch{
        if(!cancelled&&attempts<8)timer=window.setTimeout(refresh,2500);
        else if(!cancelled)setMessage("Payment verification is taking longer than expected. Please do not pay again.");
      }
    };
    void refresh();
    return()=>{cancelled=true;if(timer!==undefined)window.clearTimeout(timer);};
  },[]);
  useEffect(()=>{const params=new URLSearchParams(location.search);const claimSlug=params.get("claim");if(claimSlug&&/^[a-z0-9-]{1,48}$/.test(claimSlug)){localStorage.setItem("folio_pending_claim",claimSlug);setAuthMode("login");}if(params.get("verified")==="1")setMessage("Email verified. You can now sign in.");if(params.get("oauth")==="success"){setMessage("You are signed in.");history.replaceState(null,"",location.pathname);}else if(params.get("oauth")==="failed"){setMessage(params.get("reason")||"Sign-in could not be completed.");history.replaceState(null,"",location.pathname);}},[]);
  useEffect(()=>{
    if(!account){setMyPortfolios([]);return;}
    let active=true;setPortfoliosLoading(true);setPortfoliosError("");
    fetch("/api/portfolios").then(async r=>{const data:any=await r.json();if(!r.ok)throw new Error(data.error||"Unable to load portfolios.");return data;})
      .then((data:any)=>{if(active)setMyPortfolios(Array.isArray(data.portfolios)?data.portfolios:[]);})
      .catch((e)=>{if(active)setPortfoliosError(e instanceof Error?e.message:"Unable to load portfolios.");})
      .finally(()=>{if(active)setPortfoliosLoading(false);});
    return()=>{active=false;};
  },[account]);
  useEffect(()=>{if(!account||accountLoading)return;const slug=localStorage.getItem("folio_pending_claim");if(!slug)return;const token=localStorage.getItem("folio_claim_"+slug);if(!token){setMessage("Please open the original temporary portfolio link on this device to save it to your account.");return;}let active=true;fetch("/api/portfolio/claim",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({slug,claimToken:token})}).then(async r=>{const data:any=await r.json();if(!r.ok)throw new Error(data.error||"Unable to save this portfolio.");return data;}).then(()=>{if(!active)return;localStorage.removeItem("folio_claim_"+slug);localStorage.removeItem("folio_pending_claim");setMessage("Your Digital CV has been saved to My Portfolios. Its original link is unchanged.");fetch("/api/portfolios").then(r=>r.json()).then((d:any)=>setMyPortfolios(Array.isArray(d.portfolios)?d.portfolios:[]));history.replaceState(null,"",location.pathname);}).catch(e=>{if(active)setMessage(e instanceof Error?e.message:"Unable to save this portfolio.");});return()=>{active=false;};},[account,accountLoading]);
  function openSavedPortfolio(item:{slug:string;name:string;updatedAt:string;content:Portfolio}){
    const p=item.content;setPortfolio(p);setTemplate(p.template||"executive");setName(p.name||item.name);setHeadline(p.headline||"");setSummary(p.summary||"");setPhotoUrl(p.photoUrl||"");setPublished(true);setEditing(true);setFileName("Saved portfolio");setMessage("Your saved Digital CV is open for editing.");scrollToElement("portfolio-workspace");
  }

  useEffect(()=>{ if(!publicRoute)return; let active=true; fetch("/api/portfolio/"+encodeURIComponent(publicSlug)).then(async r=>r.ok?await r.json():null).then((row: unknown)=>{if(!active)return;const record=row as {content?: unknown}|null;if(record?.content){const p=record.content as Portfolio;setPortfolio(p);setTemplate(p.template);setName(p.name);setHeadline(p.headline);setSummary(p.summary);setPhotoUrl(p.photoUrl||"");setPublished(true);}else setPublicNotFound(true);}).catch(()=>{if(active)setPublicNotFound(true);}).finally(()=>{if(active)setPublicLoading(false);});return()=>{active=false;}; },[]);

  async function handleFile(file?:File) {
    if(!file)return;
    const isImageCV=/^image\//i.test(file.type)||/\.(png|jpe?g|webp)$/i.test(file.name);
    setBusy(true);setAutoPublishAfterUpload(false);setPublished(false);setMessage("Reading your CV…");setFileName(file.name);
    try {
      const text=await readCV(file);
      if(text.replace(/\[\[FOLIO_[^\]]+\]\]/g,"").trim().length<80) throw new Error("Kandungan CV tidak dapat dibaca dengan jelas. Sila muat naik PDF, DOCX atau gambar CV yang lebih jelas.");
      setMessage("Identifying your name…");
      const detectedName=await extractCVName(file,text);
      if(!detectedName) throw new Error("Nama pemilik CV tidak dapat dikenal pasti dengan yakin. Sila pastikan nama calon jelas pada bahagian atas dokumen.");
      setMessage("Preparing your portfolio and profile photo…");
      let extractedPhoto="";
      try { extractedPhoto=await extractCVPhoto(file); }
      catch (photoError) { console.warn("Folio: profile photo extraction skipped.",photoError); }
      const data=parseCV(text,detectedName);
      if(isImageCV&&data.experience.length===0) throw new Error("Folio could read the image, but could not confidently structure its work experience. The portfolio has not been published. Try a sharper, straight-on image or upload the original PDF.");
      setPortfolio(data);setTemplate(data.template);setName(data.name);setHeadline(data.headline);setSummary(data.summary);setPhotoUrl(extractedPhoto);
      setMessage(isImageCV?"Image CV extracted. Review the name, experience and dates before publishing. Folio will not publish an image-based CV automatically.":"Your portfolio is ready. Choose a design below, or it will publish automatically shortly.");setAutoPublishAfterUpload(!isImageCV);
      scrollToElement("portfolio-workspace");
    } catch(e) {setMessage(e instanceof Error?e.message:"Unable to read this CV.");}
    finally {setBusy(false);}
  }
  async function publish(options:{scrollToResult?:boolean}={}) {
    setAutoPublishAfterUpload(false);
    if(!currentPortfolio)return;
    if(published&&!premium){setSubscriptionIntent("update");setShowPremium(true);return;}
    // Keep the published URL stable when a user edits their display name.
    const slug=currentPortfolio.slug||name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48);
    const final={...currentPortfolio,sourceText:"",slug};
    const claimToken=localStorage.getItem("folio_claim_"+slug)||undefined;
    setBusy(true);setMessage("Preparing your share preview…");
    try {
      const socialImage=await buildSocialPreview(name,headline,photoUrl);
      const publishContent={...final,socialImage};
      setMessage("Publishing your portfolio…");
      const response=await fetch("/api/portfolio",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({slug:final.slug||final.name,name:final.name,content:publishContent,claimToken})});
      const result=await response.json().catch(()=>({error:"The publishing service returned an unreadable response."})) as {error?:string;slug?:string;url?:string;claimToken?:string};
      if(!response.ok) throw new Error(result.error||("Publishing failed (HTTP "+response.status+")."));
      const publishedSlug=result.slug||final.slug;
      if(result.claimToken)localStorage.setItem("folio_claim_"+publishedSlug,result.claimToken);
      sessionStorage.removeItem("folio_pending_publish");
      const publishedPortfolio={...publishContent,slug:publishedSlug};
      setPortfolio(publishedPortfolio);setPublished(true);setEditing(false);
      if(account){
        try{
          const libraryResponse=await fetch("/api/portfolios");
          const libraryData:any=await libraryResponse.json();
          if(libraryResponse.ok)setMyPortfolios(Array.isArray(libraryData.portfolios)?libraryData.portfolios:[]);
          else setPortfoliosError(libraryData.error||"Unable to refresh your portfolio library.");
        }catch{setPortfoliosError("Your portfolio is live, but the library could not refresh. Reload My Portfolios to try again.");}
      }
      setMessage("Your portfolio is live.");
      if(options.scrollToResult!==false)scrollToElement("publish-result","center");
    } catch(e) {setMessage(e instanceof Error?e.message:"Unable to publish this portfolio.");}
    finally {setBusy(false);}
  }
  useEffect(()=>{if(account&&pendingPublish&&!accountLoading){setPendingPublish(false);void publish({scrollToResult:true});}},[account,pendingPublish,accountLoading]);
  useEffect(()=>{if(!autoPublishAfterUpload||!portfolio||accountLoading||busy)return;const timer=window.setTimeout(()=>{setAutoPublishAfterUpload(false);void publish({scrollToResult:false});},8000);return()=>window.clearTimeout(timer);},[autoPublishAfterUpload,portfolio,accountLoading,busy,template]);

  async function submitAuth(e:React.FormEvent<HTMLFormElement>) {
    e.preventDefault();setAuthBusy(true);setAuthFeedback("");
    try {
      const endpoint=authMode==="forgot"?"forgot-password":authMode;
      const payload=authMode==="forgot"?{email:authEmail}:{fullName:authName,email:authEmail,phone:authPhone,password:authPassword};
      const response=await fetch("/api/auth/"+endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      const data:any=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||("Unable to complete this request (HTTP "+response.status+")."));
      if(authMode==="register"){
        setAuthMode("login");setAuthPassword("");setAuthFeedback(data.message||"Account created. Check your email to verify your address.");setMessage(data.message||"Account created. Check your email to verify your address.");
      }else if(authMode==="forgot"){
        setAuthMode(null);setMessage(data.message||"If a verified account exists, reset instructions have been sent.");
      }else{
        setAccount(data.account);setPremium(Boolean(data.premium));setPremiumExpiresAt(data.subscription?.expires_at||null);setAuthMode(null);setAuthPassword("");setMessage("You are signed in.");
        if(pendingPublish){setMessage("Signed in. Saving your portfolio…");}
        else if(subscriptionIntent&&!data.premium)setShowPremium(true);
        else if(subscriptionIntent&&data.premium){const intent=subscriptionIntent;setSubscriptionIntent(null);if(intent==="edit")setEditing(true);else if(intent==="pdf")window.setTimeout(()=>void download(),80);else if(intent==="update")void publish();}
      }
    } catch(err){const detail=err instanceof Error?err.message:"Unable to complete this request.";setAuthFeedback(detail);setMessage(detail);}
    finally{setAuthBusy(false);}
  }
  async function resendVerification(){
    if(!authEmail.trim()){setAuthFeedback("Enter your email address first.");return;}
    setAuthBusy(true);setAuthFeedback("");
    try{
      const response=await fetch("/api/auth/verification/resend",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:authEmail})});
      const data:any=await response.json();if(!response.ok)throw new Error(data.error||"Unable to resend verification.");
      setAuthFeedback(data.message||"If your account needs verification, a new link has been sent.");setMessage(data.message||"If your account needs verification, a new link has been sent.");
    }catch(err){const detail=err instanceof Error?err.message:"Unable to resend verification.";setAuthFeedback(detail);setMessage(detail);}
    finally{setAuthBusy(false);}
  }
  async function submitReset(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(resetPassword!==resetConfirm){setMessage("The passwords do not match.");return;}
    setResetBusy(true);
    try{
      const response=await fetch("/api/auth/reset-password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:resetToken,password:resetPassword})});
      const data:any=await response.json();if(!response.ok)throw new Error(data.error||"Unable to reset password.");
      setResetToken("");setResetPassword("");setResetConfirm("");history.replaceState(null,"",location.pathname);
      setMessage(data.message||"Password updated. Sign in with your new password.");setAuthMode("login");
    }catch(err){setMessage(err instanceof Error?err.message:"Unable to reset password.");}
    finally{setResetBusy(false);}
  }
  async function deletePortfolio(item:{slug:string;name:string}){
    if(!account||deletingSlug)return;
    const confirmed=window.confirm(`Delete “${item.name}” permanently? This will remove the published Digital CV and its database record. Anyone using its public link will no longer be able to open it.`);
    if(!confirmed)return;
    setDeletingSlug(item.slug);setPortfoliosError("");
    try{
      const response=await fetch(`/api/portfolio/${encodeURIComponent(item.slug)}`,{method:"DELETE",credentials:"same-origin",headers:{"Accept":"application/json"}});
      const data:any=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||"Unable to delete this portfolio.");
      setMyPortfolios(current=>current.filter(portfolio=>portfolio.slug!==item.slug));
      setMessage("Portfolio permanently deleted.");
      if(currentPortfolio?.slug===item.slug){setPortfolio(null);setPublished(false);setEditing(false);}
    }catch(error){setPortfoliosError(error instanceof Error?error.message:"Unable to delete this portfolio.");}
    finally{setDeletingSlug(null);}
  }
  async function signOut(){
    await fetch("/api/auth/logout",{method:"POST"});
    setAccount(null);setPremium(false);setPremiumExpiresAt(null);setMessage("You have signed out.");
  }
  async function startPremium(){
    if(billingBusy)return;
    setBillingBusy(true);
    setBillingError("");
    try {
      const paypal=selectedGateway==="paypal";
      const response=await fetch(paypal?"/api/billing/paypal/create":"/api/billing/create",{method:"POST",credentials:"same-origin",headers:{"Accept":"application/json","Content-Type":"application/json"},body:JSON.stringify(paypal?{}:{phone:billingPhone})});
      const raw=await response.text();
      let data:any={};
      try{data=raw?JSON.parse(raw):{};}catch{throw new Error("The payment service returned an unreadable response. Please try again.");}
      if(!response.ok){const diagnostic=data.diagnostic;const detail=diagnostic?` PayPal diagnostic: ${diagnostic.issue||"unknown issue"}; HTTP ${diagnostic.httpStatus||response.status}; mode ${diagnostic.mode||"unknown"}; currency ${diagnostic.currency||"unknown"}; reference ${diagnostic.debugId||"not provided"}.`:"";throw new Error((data.error||`Payment service error (${response.status}). Please try again.`)+detail);}
      const validUrl=typeof data.checkoutUrl==="string"&&/^https:\/\//i.test(data.checkoutUrl);
      const validProvider=paypal?/^https:\/\/(?:www\.)?(?:sandbox\.)?paypal\.com\//i.test(data.checkoutUrl||""):/^https:\/\/(?:dev\.)?toyyibpay\.com\//i.test(data.checkoutUrl||"");
      if(!validUrl||!validProvider)throw new Error(paypal?"PayPal did not return a valid approval link.":"ToyyibPay did not return a valid checkout link.");
      location.assign(data.checkoutUrl);
    } catch(err){
      const reason=err instanceof Error?err.message:"Unable to start checkout.";
      setBillingError(reason);
      setMessage(reason);
    } finally{setBillingBusy(false);}
  }
  async function download() {
    if(!currentPortfolio)return;
    if(!premium){setSubscriptionIntent("pdf");setShowPremium(true);return;}
    if(!published){setMessage("Publish your Digital CV first, then save the published version as PDF.");return;}
    setBusy(true);setMessage("Creating your A4 Digital CV PDF…");
    try{
      const slug=currentPortfolio.slug||currentPortfolio.name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48);
      const filename=(slug||"folio-digital-cv")+".pdf";
      const preview=document.querySelector<HTMLElement>(".workspace .live-preview");
      if(!preview)throw new Error("The Digital CV preview is not available for PDF export.");
      const blob=await createPortfolioPdf(preview);
      if(!(blob instanceof Blob)||blob.type!=="application/pdf"||blob.size<500)throw new Error("The PDF document could not be generated. Please try again.");
      const pdfFile=new File([blob],filename,{type:"application/pdf"});
      if(typeof navigator.share==="function"&&typeof navigator.canShare==="function"&&navigator.canShare({files:[pdfFile]})){
        setPendingPdfFile(pdfFile);
        setMessage("PDF ready. Tap Save PDF to Files to save or share it.");
      }else{
        const url=URL.createObjectURL(blob);
        const link=document.createElement("a");link.href=url;link.download=filename;link.style.display="none";
        document.body.appendChild(link);link.click();link.remove();
        window.setTimeout(()=>URL.revokeObjectURL(url),60000);
        setMessage("PDF generated. Check your Downloads.");
      }
    }catch(err){
      setMessage(err instanceof Error?err.message:"Unable to generate the PDF. Please try again.");
    }finally{setBusy(false);}
  }
  async function saveGeneratedPdf() {
    if(!pendingPdfFile)return;
    try{
      await navigator.share({files:[pendingPdfFile],title:pendingPdfFile.name});
      setPendingPdfFile(null);
      setMessage("PDF shared. Choose Save to Files in the iPhone share sheet to keep a copy.");
    }catch(err){
      if(err instanceof Error&&err.name==="AbortError")return;
      setMessage(err instanceof Error?err.message:"Unable to open the iPhone save options. Please try again.");
    }
  }
  if(publicRoute) return <main className="public-shell">
    <nav className="public-nav"><a className="brand" href="/"><span className="brand-mark">f.</span> folio<span className="by">by GomoGie</span></a><span>PROFESSIONAL PORTFOLIO</span></nav>
    {publicLoading&&<div className="public-state">Loading portfolio…</div>}
    {!publicLoading&&publicNotFound&&<div className="public-state"><h1>Portfolio unavailable</h1><p>This portfolio link may be incorrect or the portfolio is no longer published.</p><a href="/">Visit Folio</a></div>}
    {!publicLoading&&portfolio&&<><PortfolioPreview data={portfolio} showShare/><footer className="public-footer"><span>FOLIO BY GOMOGIE</span><span>MAKE YOUR NEXT MOVE MEMORABLE.</span></footer></>}
  </main>;
  return <main className="shell">
    <nav className="nav"><a className="brand" href="/"><span className="brand-mark">f.</span> folio<span className="by">by GomoGie</span></a><button type="button" className="mobile-nav-toggle" aria-label={mobileNavOpen?"Close navigation":"Open navigation"} aria-expanded={mobileNavOpen} aria-controls="folio-account-navigation" onClick={()=>setMobileNavOpen(v=>!v)}>{mobileNavOpen?<X size={21}/>:<Menu size={21}/>}</button><div id="folio-account-navigation" className={`nav-account${mobileNavOpen?" is-open":""}`}><span className="nav-note"><span className="live-dot"/> DIGITAL PORTFOLIO STUDIO</span>{accountLoading?null:account?<><button className="nav-link" onClick={()=>{setMobileNavOpen(false);scrollToElement("my-portfolios");}}>My portfolios</button><span className={`plan-status ${premium?"is-premium":"is-free"}`}>{premium?"PREMIUM":"FREE"}{premium&&premiumExpiresAt&&<small>Until {new Date(premiumExpiresAt.replace(" ","T")+"Z").toLocaleDateString()}</small>}</span><span className="account-email">{account.email}</span><button className="nav-link" onClick={()=>{setMobileNavOpen(false);void signOut();}}>Sign out</button></>:<button className="nav-link" onClick={()=>{setMobileNavOpen(false);setAuthMode("login");}}>Sign in</button>}</div></nav>
    <section className="hero"><div className="eyebrow"><Sparkles size={15}/> YOUR CAREER, BEAUTIFULLY PRESENTED</div><h1>One CV.<br/><em>One remarkable</em><br/>portfolio.</h1><p>Upload your CV. Folio turns your experience into a polished digital presence, automatically. Publish and share your portfolio for free. Subscribe only when you want to edit it or save a PDF.</p>
      <label className="upload-card" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void handleFile(e.dataTransfer.files[0]);}}>
        <input type="file" accept=".pdf,.docx,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" onChange={e=>void handleFile(e.target.files?.[0])}/>
        <span className="upload-icon">{busy?<LoaderCircle className="spin"/>:<UploadCloud/>}</span>
        <strong>{busy?"Creating your portfolio":"Drop your CV here or browse files"}</strong><small>PDF, DOCX or CV image (JPG, PNG, WEBP) · One upload, one portfolio</small>
      </label>
      <div className="status-line">{message}</div>
    </section>
    {account&&<section className="my-portfolios" id="my-portfolios">
      <div className="my-portfolios-head"><div><div className="eyebrow">YOUR FOLIO LIBRARY</div><h2>My portfolios</h2><p>Return to a portfolio you've already created.</p></div><span className="portfolio-count">{myPortfolios.length} {myPortfolios.length===1?"PORTFOLIO":"PORTFOLIOS"}</span></div>
      {portfoliosLoading?<p className="dashboard-state">Loading your portfolios…</p>:portfoliosError?<p className="dashboard-state">{portfoliosError}</p>:myPortfolios.length===0?<div className="dashboard-empty"><b>Your portfolio library is empty.</b><p>Once you publish a portfolio while signed in, it will appear here.</p></div>:<div className="portfolio-list">{myPortfolios.map(item=><article className="portfolio-card" key={item.slug}>
        <a className={`portfolio-card-preview template-${item.content.template||"executive"}`} href={"/"+item.slug} target="_blank" rel="noreferrer" aria-label={`View ${item.name}'s live portfolio`}>
          {item.content.photoUrl?<img src={item.content.photoUrl} alt="" loading="lazy"/>:<span className="portfolio-preview-monogram">{item.name.trim().split(/\s+/).map(part=>part[0]).slice(0,2).join("").toUpperCase()}</span>}
          <span className="portfolio-preview-brand">folio<span>.</span></span><span className="portfolio-preview-caption">DIGITAL PORTFOLIO</span>
        </a>
        <div className="portfolio-card-copy"><div className="portfolio-card-meta"><span className="portfolio-card-label"><i/> PUBLISHED</span><span className="portfolio-card-date">Updated {new Date(item.updatedAt.replace(" ","T")+"Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"})}</span></div><h3>{item.name}</h3><p>{item.content.headline||"Professional portfolio"}</p><div className="portfolio-card-actions"><a className="portfolio-action portfolio-view-action" href={"/"+item.slug} target="_blank" rel="noreferrer"><ExternalLink size={15} aria-hidden="true"/><span>View live</span></a><button className="portfolio-action portfolio-edit-action" type="button" onClick={()=>openSavedPortfolio(item)}><Pencil size={15} aria-hidden="true"/><span>Edit portfolio</span></button></div></div>
        <div className="portfolio-card-menu"><button type="button" className="portfolio-menu-trigger" aria-label="More portfolio actions" aria-expanded={portfolioMenuSlug===item.slug} onClick={()=>setPortfolioMenuSlug(current=>current===item.slug?null:item.slug)}><MoreHorizontal size={19}/></button>{portfolioMenuSlug===item.slug&&<div className="portfolio-menu-popover"><button type="button" disabled={deletingSlug!==null} onClick={()=>{setPortfolioMenuSlug(null);void deletePortfolio(item);}}><Trash2 size={15}/><span>Delete portfolio</span></button></div>}</div>
      </article>)}</div>}
    </section>}
    {portfolio&&<section className="workspace" id="portfolio-workspace">
      <div className="workspace-head"><div><div className="eyebrow"><Check size={14}/> PORTFOLIO GENERATED</div><p>{photoUrl?"Profile photo extracted from your CV.":"No embedded profile photo detected in this CV."}</p><h2>Your new professional identity.</h2><p>{fileName} · Automatically selected: {selected.name}</p></div><button className="text-button" onClick={()=>{if(!premium){setSubscriptionIntent("edit");setShowPremium(true);return;}setEditing(!editing);}}>{editing?"Close editor":"Edit details"}</button></div>
      {editing&&<div className="editor">
        <div className="editor-section-title">PROFILE</div>
        <label>Full name<input value={name} onChange={e=>setName(e.target.value)} placeholder="Enter your full name"/></label>
        <label>Professional headline<input value={headline} onChange={e=>setHeadline(e.target.value)} placeholder="Your role or professional title"/></label>
        <label>Introduction<textarea value={summary} onChange={e=>setSummary(e.target.value)} rows={4}/></label>
        <div className="editor-grid">
          <label>Email<input type="email" value={portfolio.email} onChange={e=>setPortfolio({...portfolio,email:e.target.value})}/></label>
          <label>Phone<input value={portfolio.phone} onChange={e=>setPortfolio({...portfolio,phone:e.target.value})}/></label>
          <label>Location<input value={portfolio.location} onChange={e=>setPortfolio({...portfolio,location:e.target.value})}/></label>
          <label>Website<input value={portfolio.website} onChange={e=>setPortfolio({...portfolio,website:e.target.value})}/></label>
          <label>LinkedIn<input value={portfolio.linkedin} onChange={e=>setPortfolio({...portfolio,linkedin:e.target.value})}/></label>
        </div>
        <div className="editor-section-title">EXPERIENCE</div>
        {portfolio.experience.map((item,i)=><div className="editor-repeat" data-editor-item="experience" key={i}>
          <label>Job title<input value={item.role} onChange={e=>setPortfolio({...portfolio,experience:portfolio.experience.map((x,j)=>j===i?{...x,role:e.target.value}:x)})}/></label>
          <label>Company<input value={item.company} onChange={e=>setPortfolio({...portfolio,experience:portfolio.experience.map((x,j)=>j===i?{...x,company:e.target.value}:x)})}/></label>
          <label>Dates<input value={item.dates} onChange={e=>setPortfolio({...portfolio,experience:portfolio.experience.map((x,j)=>j===i?{...x,dates:e.target.value}:x)})}/></label>
          <label>Responsibilities / achievements<textarea value={item.description} rows={3} onChange={e=>setPortfolio({...portfolio,experience:portfolio.experience.map((x,j)=>j===i?{...x,description:e.target.value}:x)})}/></label>
          <button type="button" className="remove-row" onClick={()=>{setPortfolio({...portfolio,experience:portfolio.experience.filter((_,j)=>j!==i)});focusEditorItem("experience",i);}}>Remove experience</button>
        </div>)}
        <button type="button" className="add-row" data-editor-add="experience" onClick={()=>{const nextIndex=portfolio.experience.length;setPortfolio({...portfolio,experience:[...portfolio.experience,{role:"",company:"",dates:"",description:""}]});focusEditorItem("experience",nextIndex);}}>+ Add experience</button>
        <div className="editor-section-title">ACHIEVEMENTS</div>
        <label>One achievement per line<textarea rows={3} value={(portfolio.achievements||[]).join("\n")} onChange={e=>setPortfolio({...portfolio,achievements:e.target.value.split("\n").map(x=>x.trim()).filter(Boolean)})}/></label>
        <div className="editor-section-title">EXPERTISE & SKILLS</div>
        <label>Skills (separate each skill with a comma)<textarea rows={3} value={portfolio.skills.join(", ")} onChange={e=>setPortfolio({...portfolio,skills:e.target.value.split(",").map(x=>x.trim()).filter(Boolean)})}/></label>
        <div className="editor-section-title">PROJECTS</div>
        {portfolio.projects.map((item,i)=><div className="editor-repeat" data-editor-item="project" key={i}>
          <label>Project name<input value={item.name} onChange={e=>setPortfolio({...portfolio,projects:portfolio.projects.map((x,j)=>j===i?{...x,name:e.target.value}:x)})}/></label>
          <label>Description<textarea rows={2} value={item.description} onChange={e=>setPortfolio({...portfolio,projects:portfolio.projects.map((x,j)=>j===i?{...x,description:e.target.value}:x)})}/></label>
          <button type="button" className="remove-row" onClick={()=>{setPortfolio({...portfolio,projects:portfolio.projects.filter((_,j)=>j!==i)});focusEditorItem("project",i);}}>Remove project</button>
        </div>)}
        <button type="button" className="add-row" data-editor-add="project" onClick={()=>{const nextIndex=portfolio.projects.length;setPortfolio({...portfolio,projects:[...portfolio.projects,{name:"",description:""}]});focusEditorItem("project",nextIndex);}}>+ Add project</button>
        <div className="editor-section-title">EDUCATION & CREDENTIALS</div>
        <label>One qualification per line<textarea rows={4} value={portfolio.education.join("\n")} onChange={e=>setPortfolio({...portfolio,education:e.target.value.split("\n").map(x=>x.trim()).filter(Boolean)})}/></label>
        
      </div>}
      <div className="auto-template-note"><Check size={15}/> Recommended design: <strong>{selected.name}</strong>. You can preview and choose another design below.</div>
      <section className="template-picker" aria-labelledby="template-picker-title">
        <div className="template-picker-head"><div><span className="eyebrow">YOUR DESIGN</span><h3 id="template-picker-title">Choose your portfolio template</h3><p>Your CV content stays the same. Only the visual design changes. Folio will publish automatically after a short preview window.</p></div><span className="template-current" aria-live="polite">Selected: {selected.name}</span></div>
        <div className="template-options">
          {templates.map(option=><button type="button" key={option.id} className={"template-option "+(template===option.id?"is-selected":"")} aria-pressed={template===option.id} onClick={()=>{setTemplate(option.id);}}>
            <span className={"template-swatch swatch-"+option.id} aria-hidden="true"><i/><i/><i/></span>
            <span className="template-option-copy"><strong>{option.name}</strong><small>{option.desc}</small></span>
            <span className="template-option-check">{template===option.id?"Selected":"Preview"}</span>
          </button>)}
        </div>
        {published&&!premium&&<p className="template-plan-note">You can preview all four designs. Applying a different design to an already published portfolio is an update and requires Premium.</p>}
      </section>
      {currentPortfolio&&<PortfolioPreview data={currentPortfolio} showShare={published}/>}
      <div className="workspace-status" role="status" aria-live="polite">{message}</div>
      <div className="actions"><button className="primary" disabled={busy} onClick={()=>void publish({scrollToResult:true})}>{busy?<LoaderCircle className="spin" size={17}/>:<Globe2 size={17}/>} {busy?"Publishing…":published?"Update published portfolio":"Publish portfolio"} {!busy&&<ArrowRight size={16}/>}</button><button className="secondary" disabled={busy} onClick={()=>pendingPdfFile?void saveGeneratedPdf():void download()}><Download size={17}/> {busy?"Generating PDF…":pendingPdfFile?"Save PDF to Files":"Save as PDF"}</button></div>
      {(published||message!=="Your portfolio has been generated.")&&<div className="published" id="publish-result" role="status" aria-live="polite"><Check size={17}/><span><b>{published?"Portfolio published.":message}</b>{published&&<div className="published-link"><a className="view-digital-cv" href={"/"+(portfolio.slug||name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48))} target="_blank" rel="noreferrer"><Globe2 size={15}/> View your Digital CV <ArrowRight size={14}/></a><small>folio.hellogomogie.com/{portfolio.slug||name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48)}</small></div>}</span></div>}
    </section>}
    <section className="how"><div className="eyebrow">THE SIMPLE WAY TO STAND OUT</div><div className="steps"><div><b>01</b><h3>Upload</h3><p>Give Folio your existing CV.</p></div><div><b>02</b><h3>Organise</h3><p>Your story is organised into a professional portfolio.</p></div><div><b>03</b><h3>Go live</h3><p>Get a shareable digital presence.</p></div></div></section>
    <footer><span>FOLIO BY GOMOGIE</span><span>MAKE YOUR NEXT MOVE MEMORABLE.</span></footer>
    {resetToken&&<div className="modal-backdrop" role="presentation"><section className="account-modal" role="dialog" aria-modal="true" aria-labelledby="reset-title">
      <div className="eyebrow">ACCOUNT SECURITY</div><h2 id="reset-title">Choose a new password</h2><p>Your reset link is valid for one hour. Use at least 9 characters.</p>
      <form onSubmit={submitReset}>
        <label>New password<input required type="password" minLength={9} autoComplete="new-password" value={resetPassword} onChange={e=>setResetPassword(e.target.value)}/></label>
        <label>Confirm new password<input required type="password" minLength={9} autoComplete="new-password" value={resetConfirm} onChange={e=>setResetConfirm(e.target.value)}/></label>
        <button className="primary modal-submit" disabled={resetBusy}>{resetBusy?"Updating…":"Update password"}</button>
      </form>
    </section></div>}
    {authMode&&<div className="modal-backdrop" role="presentation" onClick={()=>setAuthMode(null)}><section className="account-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title" onClick={e=>e.stopPropagation()}>
      <button className="modal-close" type="button" onClick={()=>setAuthMode(null)} aria-label="Close">×</button>
      <div className="eyebrow">YOUR FOLIO ACCOUNT</div><h2 id="auth-title">{authMode==="register"?"Create your account":authMode==="forgot"?"Reset your password":"Welcome back"}</h2>
      <p>{authMode==="register"?"Create an account. We'll email you a verification link before sign-in is enabled.":authMode==="forgot"?"Enter your account email and we'll send a secure reset link if it exists.":"Sign in to save and publish your portfolio for free. No subscription is needed to use your published link."}</p>
      {authMode==="register"&&<div className="signup-plan-compare"><strong>Choose what you need — Free is enough to keep your portfolio online.</strong><div className="access-table-wrap"><table className="access-table"><thead><tr><th>Function</th><th>Free Account</th><th>Premium</th></tr></thead><tbody><tr><td>Publish Digital CV</td><td>✓</td><td>✓</td></tr><tr><td>Personal link, sharing & public viewing</td><td>✓</td><td>✓</td></tr><tr><td>Keep portfolio online & My Portfolios</td><td>✓</td><td>✓</td></tr><tr><td>Edit and update Digital CV</td><td>—</td><td>✓</td></tr><tr><td>Save / Download A4 PDF</td><td>—</td><td>✓</td></tr><tr><td>Price</td><td>RM0</td><td>{billingCountry===null?"Checking regional price…":(billingCurrency==="MYR"?"RM":"USD")+billingAmount+" / 30 days"}</td></tr></tbody></table></div></div>}
      {authMode!=="forgot"&&<div className="oauth-options">
        <a className="oauth-button" href="/api/auth/oauth/google"><span className="oauth-google-mark">G</span>Continue with Google</a>
        <a className="oauth-button" href="/api/auth/oauth/facebook"><span className="oauth-facebook-mark">f</span>Continue with Facebook</a>
        <div className="oauth-divider"><span>OR CONTINUE WITH EMAIL</span></div>
      </div>}
      <form onSubmit={submitAuth}>
        {authMode==="register"&&<><label>Full name<input required autoComplete="name" value={authName} onChange={e=>setAuthName(e.target.value)}/></label><label>Phone number<input required autoComplete="tel" value={authPhone} onChange={e=>setAuthPhone(e.target.value)} placeholder="0123456789"/></label></>}
        <label>Email address<input required type="email" autoComplete="email" value={authEmail} onChange={e=>setAuthEmail(e.target.value)}/></label>
        {authMode!=="forgot"&&<label>Password<input required type="password" minLength={9} autoComplete={authMode==="register"?"new-password":"current-password"} value={authPassword} onChange={e=>setAuthPassword(e.target.value)} placeholder={authMode==="register"?"At least 9 characters":""}/></label>}
        <button className="primary modal-submit" disabled={authBusy}>{authBusy?"Please wait…":authMode==="register"?"Create account":authMode==="forgot"?"Send reset link":"Sign in"}</button>
      </form>
      {authFeedback&&<p className="auth-feedback" role="status" aria-live="polite">{authFeedback}</p>}
      {authMode==="login"&&<button className="modal-switch" type="button" onClick={()=>{setAuthFeedback("");setAuthMode("forgot");}}>Forgot password?</button>}
      {authMode==="login"&&<button className="modal-switch" type="button" disabled={authBusy} onClick={()=>void resendVerification()}>Resend verification email</button>}
      {authMode!=="forgot"&&<button className="modal-switch" type="button" onClick={()=>{setAuthFeedback("");setAuthMode(authMode==="register"?"login":"register");}}>{authMode==="register"?"Already have an account? Sign in":"New to Folio? Create an account"}</button>}
      {authMode==="forgot"&&<button className="modal-switch" type="button" onClick={()=>setAuthMode("login")}>Back to sign in</button>}
    </section></div>}
    {showPremium&&<div className="modal-backdrop" role="presentation" onClick={()=>{setShowPremium(false);setSubscriptionIntent(null);}}><section className="account-modal premium-modal" role="dialog" aria-modal="true" aria-labelledby="premium-title" onClick={e=>e.stopPropagation()}>
      <button className="modal-close" type="button" onClick={()=>{setShowPremium(false);setSubscriptionIntent(null);}} aria-label="Close">×</button>
      <div className="eyebrow">FREE OR PREMIUM — YOU CHOOSE</div><h2 id="premium-title">Your portfolio.<br/>Your choice.</h2>
      <p className="access-intro">Publish your Digital CV once and use its personal link for free. Subscribe only if you need to make changes or download a PDF.</p>
      <div className="access-table-wrap"><table className="access-table"><thead><tr><th>Function</th><th>Free Account</th><th>Premium</th></tr></thead><tbody><tr><td>Publish Digital CV</td><td>✓</td><td>✓</td></tr><tr><td>Personal portfolio link</td><td>✓</td><td>✓</td></tr><tr><td>Share and public viewing</td><td>✓</td><td>✓</td></tr><tr><td>Keep portfolio online</td><td>✓</td><td>✓</td></tr><tr><td>Edit Digital CV content</td><td>—</td><td>✓</td></tr><tr><td>Update published Digital CV</td><td>—</td><td>✓</td></tr><tr><td>Save / Download A4 PDF</td><td>—</td><td>✓</td></tr><tr><td>Price</td><td>RM0</td><td>{billingCountry===null?"—":(billingCurrency==="MYR"?"RM":"USD")+billingAmount} / 30 days</td></tr></tbody></table></div>
      {account&&<div className="payment-method-options" role="group" aria-label="Payment method">
        {billingCountry===null?<span>Checking available payment method…</span>:billingCountry==="MY"?<>
          <button type="button" className={selectedGateway==="toyyibpay"?"primary":"secondary"} aria-pressed={selectedGateway==="toyyibpay"} onClick={()=>{setSelectedGateway("toyyibpay");setBillingError("");}}>ToyyibPay · Malaysia</button>
          <button type="button" className={selectedGateway==="paypal"?"primary":"secondary"} aria-pressed={selectedGateway==="paypal"} onClick={()=>{setSelectedGateway("paypal");setBillingError("");}}>PayPal · Malaysia</button>
        </>:<span>PayPal · International</span>}
      </div>}
      {account&&!account.phone&&selectedGateway==="toyyibpay"&&<label className="billing-phone-label">Phone number for ToyyibPay<input type="tel" inputMode="tel" autoComplete="tel" placeholder="e.g. 0123456789 or +60123456789" value={billingPhone} onChange={e=>setBillingPhone(e.target.value)} required/></label>}
      <button type="button" className="primary modal-submit" disabled={billingBusy||Boolean(account&&billingCountry===null)} onClick={()=>{setBillingError("");if(!account){setShowPremium(false);setAuthMode("login");}else void startPremium();}}>{billingBusy?"Preparing checkout…":account?billingCountry===null?"Checking payment method…":"Continue to "+(selectedGateway==="paypal"?(billingCurrency+" "+billingAmount):"ToyyibPay — RM"+billingAmount):"Sign in to get Premium"}</button>
      {billingError&&<p className="billing-error" role="alert">{billingError}</p>}
      <button type="button" className="modal-switch" onClick={()=>{setShowPremium(false);setSubscriptionIntent(null);setMessage("Free account selected. Your published portfolio stays live and can be shared without a subscription.");}}>Continue with Free — no subscription</button>
      <p className="modal-note">Premium access begins after payment is verified and lasts 30 days.</p>
    </section></div>}
  </main>;
}

function PortfolioPreview({data,showShare=false}:{data:Portfolio;showShare?:boolean}) {
  const [copied,setCopied]=useState(false);
  const portfolioUrl=window.location.pathname.split("/").filter(Boolean).length>0?window.location.href:window.location.origin+"/"+data.slug;
  async function copyPortfolioLink(){
    try{await navigator.clipboard.writeText(portfolioUrl);setCopied(true);window.setTimeout(()=>setCopied(false),2200);}
    catch{const field=document.createElement("textarea");field.value=portfolioUrl;field.style.position="fixed";field.style.opacity="0";document.body.appendChild(field);field.select();const ok=document.execCommand("copy");field.remove();if(ok){setCopied(true);window.setTimeout(()=>setCopied(false),2200);}else window.prompt("Copy your Digital CV link:",portfolioUrl);}
  }
  async function sharePortfolio(){
    if(navigator.share){try{await navigator.share({title:data.name+" — Folio Digital CV",text:"View my professional Digital CV",url:portfolioUrl});return;}catch(error){if(error instanceof Error&&error.name==="AbortError")return;}}
    await copyPortfolioLink();
  }
  const initials=data.name.trim().split(/\s+/).map(x=>x[0]).slice(0,2).join("").toUpperCase();
  const headline=(data.headline||"").replace(/^[•●▪◦‣*\s]+/,"").replace(/[&,:;–—-]+\s*$/,"").trim();
  return <article className={`live-preview template-${data.template || "professional"}`}>
    <div className="live-preview-top"><a className="live-brand" href="#"><em>f.</em> folio<small>BY GOMOGIE</small></a><div className="live-top-actions"><span>PROFESSIONAL PORTFOLIO</span>{showShare&&<div className="live-share-actions"><button type="button" onClick={()=>void sharePortfolio()} aria-label="Share Digital CV" title="Share Digital CV"><Share2 size={15}/><span>Share</span></button><button type="button" onClick={()=>void copyPortfolioLink()} aria-label="Copy Digital CV link" title="Copy Digital CV link">{copied?<Check size={15}/>:<Copy size={15}/>}<span>{copied?"Copied":"Copy link"}</span></button></div>}</div></div>
    <section className="live-hero">
      <div className="live-hero-copy"><div className="live-eyebrow">PROFESSIONAL PROFILE /</div><h2>{data.name}</h2>{headline&&<h3>{headline}</h3>}{data.summary&&<p>{data.summary}</p>}{data.location&&<div className="live-meta"><span>✳ {data.location}</span></div>}</div>
      <div className="live-portrait">{data.photoUrl?<img src={data.photoUrl} alt={data.name}/>:<b>{initials}</b>}</div>
      <div className="live-scroll">SCROLL TO EXPLORE ↓</div>
    </section>
    {(data.experience.length>0||data.projects.length>0||data.skills.length>0)&&<div className="live-stats">
      {data.experience.length>0&&<div><strong>{String(data.experience.length).padStart(2,"0")}</strong><span>Career chapters</span></div>}
      {data.projects.length>0&&<div><strong>{String(data.projects.length).padStart(2,"0")}</strong><span>Selected projects</span></div>}
      {data.skills.length>0&&<div><strong>{String(data.skills.length).padStart(2,"0")}</strong><span>Areas of expertise</span></div>}
    </div>}
    {data.projects.length>0&&<section className="live-section"><div className="live-section-head"><div><div className="live-eyebrow">01 / SELECTED WORK</div><h3>Ideas into<br/>impact.</h3></div><p>A selection of projects and contributions that reflect the work, thinking and experience behind this journey.</p></div><div className="live-work-grid">{data.projects.map((x,i)=><article className="live-work-card" key={i}><div className={"live-work-art art-"+(i%4)}><span>0{i+1}</span><b>{x.name}</b><i>SELECTED WORK</i></div><div className="live-work-copy"><strong>{x.name}</strong>{x.description&&<p>{x.description}</p>}</div></article>)}</div></section>}
    {data.experience.length>0&&<section className="live-section"><div className="live-section-head"><div><div className="live-eyebrow">02 / THE JOURNEY</div><h3>Experience<br/>that moves.</h3></div><p>Professional milestones, roles and the people and teams behind the work.</p></div><div className="live-career-list">{data.experience.map((x,i)=><article className="live-career-row" key={i}><div className="live-career-index">0{i+1}</div><div><div className="live-career-date">{x.dates}</div><h4>{x.role||x.company}</h4><div className="live-career-company">{x.company}</div>{x.description&&<ul>{x.description.split(" • ").map((point,j)=><li key={j}>{point}</li>)}</ul>}</div></article>)}</div></section>}
    {data.skills.length>0&&<section className="live-section"><div className="live-section-head"><div><div className="live-eyebrow">03 / EXPERTISE</div><h3>What I bring<br/>to the table.</h3></div></div><div className="live-skill-cloud">{data.skills.map(x=><span key={x}>{x}</span>)}</div></section>}
    {data.education.length>0&&<section className="live-section"><div className="live-section-head"><div><div className="live-eyebrow">04 / BACKGROUND</div><h3>Learning never<br/>stands still.</h3></div></div><div className="live-edu-grid">{data.education.map((x,i)=><div key={i}>{x}</div>)}</div></section>}
    {data.courses?.length>0&&<section className="live-section"><div className="live-section-head"><div><div className="live-eyebrow">05 / PROFESSIONAL DEVELOPMENT</div><h3>Always learning.</h3></div></div><div className="live-skill-cloud">{data.courses.map(x=><span key={x}>{x}</span>)}</div></section>}
    <section className="live-section"><div className="live-contact"><div><div className="live-contact-eyebrow">HAVE A PROJECT / AN OPPORTUNITY?</div><h3>Let's make<br/>what's next.</h3><div className="live-contact-links">{data.email&&<a href={"mailto:"+data.email}>Email ↗</a>}{data.phone&&<a href={"tel:"+data.phone.replace(/[^+\d]/g,"")}>Call ↗</a>}{data.linkedin&&<a href={"https://"+data.linkedin.replace(/^https?:\/\//,"")} target="_blank" rel="noreferrer">LinkedIn ↗</a>}{data.website&&<a href={"https://"+data.website.replace(/^https?:\/\//,"")} target="_blank" rel="noreferrer">Website ↗</a>}</div></div><p>Open to meaningful conversations, new collaborations and opportunities to create something valuable.</p></div></section>
    <div className="live-preview-foot"><span>© {new Date().getFullYear()} {data.name}</span><span>CRAFTED WITH FOLIO BY GOMOGIE</span></div>
  </article>;
}
