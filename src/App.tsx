import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, Download, Globe2, LayoutTemplate, LoaderCircle, Sparkles, UploadCloud } from "lucide-react";
import { extractCVPhoto, parseCV, readCV } from "./parser";
import type { Portfolio } from "./types";

const templates: {id: Portfolio["template"];name:string;desc:string}[] = [
  {id:"executive",name:"Executive",desc:"Confident, editorial and leadership-focused"},
  {id:"creative",name:"Creative",desc:"Expressive layouts for visual professionals"},
  {id:"developer",name:"Developer",desc:"Structured, technical and modern"},
  {id:"professional",name:"Professional",desc:"Clean and versatile for every career"}
];

export default function App() {
  const [portfolio,setPortfolio]=useState<Portfolio|null>(null);
  const [busy,setBusy]=useState(false);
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
  const selected=useMemo(()=>templates.find(t=>t.id===template)!,[template]);
  useEffect(()=>{ if(!publicRoute)return; let active=true; fetch("/api/portfolio/"+encodeURIComponent(publicSlug)).then(async r=>r.ok?await r.json():null).then((row: unknown)=>{if(!active)return;const record=row as {content?: unknown}|null;if(record?.content){const p=record.content as Portfolio;setPortfolio(p);setTemplate(p.template);setName(p.name);setHeadline(p.headline);setSummary(p.summary);setPhotoUrl(p.photoUrl||"");setPublished(true);}else setPublicNotFound(true);}).catch(()=>{if(active)setPublicNotFound(true);}).finally(()=>{if(active)setPublicLoading(false);});return()=>{active=false;}; },[]);

  async function handleFile(file?:File) {
    if(!file)return;
    setBusy(true);setPublished(false);setMessage("Reading your CV…");setFileName(file.name);
    try {
      const [text, extractedPhoto]=await Promise.all([readCV(file),extractCVPhoto(file)]);
      if(text.trim().length<80) throw new Error("We couldn't extract enough selectable text from this file.");
      const data=parseCV(text);
      setPortfolio(data);setTemplate(data.template);setName(data.name);setHeadline(data.headline);setSummary(data.summary);setPhotoUrl(extractedPhoto);
      setMessage("Your portfolio has been generated.");
    } catch(e) {setMessage(e instanceof Error?e.message:"Unable to read this CV.");}
    finally {setBusy(false);}
  }
  async function publish() {
    if(!portfolio)return;
    const slug=name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48);
    const final={...portfolio,sourceText:"",name,headline,summary,photoUrl,template,slug};
    setBusy(true);setMessage("Publishing your portfolio…");
    try {
      const response=await fetch("/api/portfolio",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({slug:final.slug||final.name,name:final.name,content:final})});
      const result=await response.json().catch(()=>({error:"The publishing service returned an unreadable response."})) as {error?:string;slug?:string;url?:string};
      if(!response.ok) throw new Error(result.error||`Publishing failed (HTTP ${response.status}).`);
      const publishedSlug=result.slug||final.slug;
      const publishedPortfolio={...final,slug:publishedSlug};
      setPortfolio(publishedPortfolio);setPublished(true);setEditing(false);
      setMessage("Your portfolio is live.");
    } catch(e) {setMessage(e instanceof Error?e.message:"Unable to publish this portfolio.");}
    finally {setBusy(false);}
  }
  function download() {
    if(!portfolio)return;
    const html=`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${name} — Portfolio</title><style>body{font:16px/1.7 Inter,Arial,sans-serif;max-width:900px;margin:8vh auto;padding:24px;color:#172638}h1{font-size:clamp(42px,8vw,76px);line-height:1.05}small{color:#638078}section{padding:28px 0;border-top:1px solid #ddd}a{color:#087f79}</style></head><body><small>PROFESSIONAL PORTFOLIO</small><h1>${escapeHtml(name)}</h1><h2>${escapeHtml(headline)}</h2><p>${escapeHtml(summary)}</p><section><h2>Experience</h2>${portfolio.experience.map(x=>'<h3>'+escapeHtml(x.role||x.company)+'</h3><p>'+escapeHtml(x.company+' · '+x.dates)+'</p><p>'+escapeHtml(x.description)+'</p>').join("")}</section><section><h2>Expertise</h2><p>${portfolio.skills.map(escapeHtml).join(" · ")}</p></section><section><h2>Projects</h2>${portfolio.projects.map(x=>'<h3>'+escapeHtml(x.name)+'</h3>').join("")}</section><section><h2>Education</h2><p>${portfolio.education.map(escapeHtml).join("<br>")}</p></section><section><h2>Contact</h2><p>${escapeHtml(portfolio.email)} · ${escapeHtml(portfolio.phone)}</p></section></body></html>`;
    const blob=new Blob([html],{type:"text/html"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=(portfolio.slug||"portfolio")+".html";a.click();URL.revokeObjectURL(url);
  }
  const escapeHtml=(s:string)=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
  if(publicRoute) return <main className="public-shell">
    <nav className="public-nav"><a className="brand" href="/"><span className="brand-mark">f.</span> folio<span className="by">by GomoGie</span></a><span>PROFESSIONAL PORTFOLIO</span></nav>
    {publicLoading&&<div className="public-state">Loading portfolio…</div>}
    {!publicLoading&&publicNotFound&&<div className="public-state"><h1>Portfolio unavailable</h1><p>This portfolio link may be incorrect or the portfolio is no longer published.</p><a href="/">Visit Folio</a></div>}
    {!publicLoading&&portfolio&&<><PortfolioPreview data={portfolio}/><footer className="public-footer"><span>FOLIO BY GOMOGIE</span><span>MAKE YOUR NEXT MOVE MEMORABLE.</span></footer></>}
  </main>;
  return <main className="shell">
    <nav className="nav"><a className="brand" href="#"><span className="brand-mark">f.</span> folio<span className="by">by GomoGie</span></a><span className="nav-note"><span className="live-dot"/> DIGITAL PORTFOLIO STUDIO</span></nav>
    <section className="hero"><div className="eyebrow"><Sparkles size={15}/> YOUR CAREER, BEAUTIFULLY PRESENTED</div><h1>One CV.<br/><em>One remarkable</em><br/>portfolio.</h1><p>Upload your CV. Folio turns your experience into a polished digital presence, automatically.</p>
      <label className="upload-card" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void handleFile(e.dataTransfer.files[0]);}}>
        <input type="file" accept=".pdf,.docx,application/pdf" onChange={e=>void handleFile(e.target.files?.[0])}/>
        <span className="upload-icon">{busy?<LoaderCircle className="spin"/>:<UploadCloud/>}</span>
        <strong>{busy?"Creating your portfolio":"Drop your CV here or browse files"}</strong><small>PDF or DOCX · Your portfolio starts with one upload</small>
      </label>
      <div className="status-line">{message}</div>
    </section>
    {portfolio&&<section className="workspace">
      <div className="workspace-head"><div><div className="eyebrow"><Check size={14}/> PORTFOLIO GENERATED</div><p>{photoUrl?"Profile photo extracted from your CV.":"No embedded profile photo detected in this CV."}</p><h2>Your new professional identity.</h2><p>{fileName} · Automatically selected: {selected.name}</p></div><button className="text-button" onClick={()=>setEditing(!editing)}>{editing?"Close editor":"Edit details"}</button></div>
      {editing&&<div className="editor"><label>Full name<input value={name} onChange={e=>setName(e.target.value)} placeholder="Enter your full name"/></label><label>Professional headline<input value={headline} onChange={e=>setHeadline(e.target.value)}/></label><label>Introduction<textarea value={summary} onChange={e=>setSummary(e.target.value)}/></label><div className="template-picker"><strong>Choose a design (optional)</strong>{templates.map(t=><button key={t.id} className={template===t.id?"template active":"template"} onClick={()=>setTemplate(t.id)}><LayoutTemplate size={16}/><span><b>{t.name}</b><small>{t.desc}</small></span></button>)}</div></div>}
      <PortfolioPreview data={{...portfolio,name,headline,summary,photoUrl,template}}/>
      <div className="actions"><button className="primary" disabled={busy} onClick={()=>void publish()}>{busy?<LoaderCircle className="spin" size={17}/>:<Globe2 size={17}/>} {busy?"Publishing…":published?"Update published portfolio":"Publish portfolio"} {!busy&&<ArrowRight size={16}/>}</button><button className="secondary" onClick={download}><Download size={17}/> Export HTML</button></div>
      {(published||message!=="Your portfolio has been generated.")&&<div className="published" role="status" aria-live="polite"><Check size={17}/><span><b>{published?"Portfolio published.":message}</b>{published&&<small><a href={"/"+(portfolio.slug||name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48))}>folio.hellogomogie.com/{portfolio.slug||name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48)}</a></small>}</span></div>}
    </section>}
    <section className="how"><div className="eyebrow">THE SIMPLE WAY TO STAND OUT</div><div className="steps"><div><b>01</b><h3>Upload</h3><p>Give Folio your existing CV.</p></div><div><b>02</b><h3>Organise</h3><p>Your story is organised into a professional portfolio.</p></div><div><b>03</b><h3>Go live</h3><p>Get a shareable digital presence.</p></div></div></section>
    <footer><span>FOLIO BY GOMOGIE</span><span>MAKE YOUR NEXT MOVE MEMORABLE.</span></footer>
  </main>;
}

function PortfolioPreview({data}:{data:Portfolio}) {
  return <article className={`preview theme-${data.template}`}>
    <div className="preview-top"><span>PORTFOLIO / {data.template.toUpperCase()}</span><span>AVAILABLE FOR OPPORTUNITIES</span></div>
    <div className="preview-hero"><div><div className="eyebrow">PROFILE & CAREER</div><h2>{data.name}</h2><h3>{data.headline}</h3><p>{data.summary}</p><div className="contact">{[data.email,data.phone,data.linkedin].filter(Boolean).join("　/　")}</div></div><div className="monogram">{data.photoUrl?<img src={data.photoUrl} alt={data.name}/>:data.name.split(/\s+/).map(x=>x[0]).slice(0,2).join("")}</div></div>
    {data.experience.length>0&&<section className="preview-section"><h3>EXPERIENCE</h3>{data.experience.map((x,i)=><div className="timeline" key={i}><b>{x.role||x.company}</b><span>{x.company} · {x.dates}</span><p>{x.description}</p></div>)}</section>}
    {data.skills.length>0&&<section className="preview-section"><h3>EXPERTISE</h3><div className="chips">{data.skills.map(x=><span key={x}>{x}</span>)}</div></section>}
    {data.projects.length>0&&<section className="preview-section"><h3>SELECTED WORK</h3><div className="project-grid">{data.projects.map((x,i)=><div key={i}><small>0{i+1} / PROJECT</small><b>{x.name}</b></div>)}</div></section>}
    {data.education.length>0&&<section className="preview-section"><h3>EDUCATION & CREDENTIALS</h3>{data.education.map((x,i)=><p key={i}>{x}</p>)}</section>}
    <div className="preview-foot"><b>{data.name}</b><span>PROFESSIONAL PORTFOLIO</span></div>
  </article>;
}