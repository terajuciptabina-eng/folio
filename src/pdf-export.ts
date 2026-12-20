import type { Portfolio } from "./types";

type JsPdfDoc = {
  setFillColor(r:number,g:number,b:number):void; setTextColor(r:number,g:number,b:number):void;
  setDrawColor(r:number,g:number,b:number):void; setLineWidth(width:number):void; setPage(page:number):void; setFont(name:string,style?:string):void;
  setFontSize(size:number):void; text(text:string|string[],x:number,y:number,opts?:any):void;
  splitTextToSize(text:string,width:number):string[]; line(x1:number,y1:number,x2:number,y2:number):void;
  roundedRect(x:number,y:number,w:number,h:number,rx:number,ry:number,style:string):void;
  addPage():void; addImage(data:string,format:string,x:number,y:number,w:number,h:number,alias?:string,compression?:string):void;
  output(type:"blob"):Blob;
};
type JsPdfCtor = new (options:any)=>JsPdfDoc;
declare global { interface Window { jspdf?: { jsPDF: JsPdfCtor } } }

async function loadJsPdf():Promise<JsPdfCtor>{
  if(window.jspdf?.jsPDF)return window.jspdf.jsPDF;
  await new Promise<void>((resolve,reject)=>{
    const existing=document.querySelector<HTMLScriptElement>('script[data-folio-jspdf]');
    if(existing){existing.addEventListener("load",()=>resolve(),{once:true});existing.addEventListener("error",()=>reject(new Error("PDF engine failed to load.")),{once:true});return;}
    const script=document.createElement("script");script.dataset.folioJspdf="true";
    script.src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.2/jspdf.umd.min.js";
    script.onload=()=>resolve();script.onerror=()=>reject(new Error("PDF engine failed to load. Check your connection."));
    document.head.appendChild(script);
  });
  const ctor=window.jspdf?.jsPDF;if(!ctor)throw new Error("PDF engine did not initialise.");return ctor;
}
function clean(value:string){return (value||"").replace(/[\u0000-\u001f]/g," ").replace(/\s+/g," ").trim();}
async function imageData(url:string):Promise<{data:string;format:"PNG"|"JPEG"}|null>{
  if(!url)return null;
  try{const response=await fetch(url,{mode:"cors"});if(!response.ok)return null;const blob=await response.blob();if(!/^image\/(png|jpeg|webp)$/i.test(blob.type))return null;
    const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(blob);});
    return {data,format:blob.type==="image/png"?"PNG":"JPEG"};
  }catch{return null;}
}
export async function createPortfolioPdf(data:Portfolio):Promise<Blob>{
  const JsPDF=await loadJsPdf();
  const doc=new JsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
  const W=210,H=297,M=17,contentW=W-M*2;
  const palettes={
    executive:{bg:[255,255,255],ink:[27,42,58],accent:[37,83,112],muted:[103,116,128],panel:[239,243,246]},
    creative:{bg:[33,19,41],ink:[255,248,242],accent:[255,150,126],muted:[215,194,207],panel:[54,36,61]},
    developer:{bg:[17,31,48],ink:[239,246,250],accent:[89,210,190],muted:[164,185,199],panel:[29,48,67]},
    professional:{bg:[255,255,255],ink:[35,51,60],accent:[43,111,105],muted:[105,120,124],panel:[239,244,242]}
  } as const;
  const p=palettes[data.template||"professional"]||palettes.professional;
  let page=1,y=18;
  const fill=(c:readonly number[])=>doc.setFillColor(c[0],c[1],c[2]);
  const ink=(c:readonly number[])=>doc.setTextColor(c[0],c[1],c[2]);
  const newPage=()=>{doc.addPage();page++;fill(p.bg);doc.roundedRect(0,0,W,H,0,0,"F");y=18;};
  fill(p.bg);doc.roundedRect(0,0,W,H,0,0,"F");
  const textBlock=(value:string,size=9,color=p.ink,bold=false,width=contentW,leading=4.5)=>{
    const v=clean(value);if(!v)return;
    doc.setFont("helvetica",bold?"bold":"normal");doc.setFontSize(size);ink(color);
    const lines=doc.splitTextToSize(v,width);
    for(const line of lines){if(y>H-M-9)newPage();doc.text(line,M,y);y+=leading;}
    y+=1.5;
  };
  const section=(title:string)=>{
    if(y>H-45)newPage();
    y+=3;doc.setDrawColor(p.accent[0],p.accent[1],p.accent[2]);doc.setLineWidth(.5);doc.line(M,y,W-M,y);y+=7;
    doc.setFont("helvetica","bold");doc.setFontSize(9);ink(p.accent);doc.text(title.toUpperCase(),M,y);y+=7;
  };
  const bullet=(value:string)=>{
    const v=clean(value);if(!v)return;
    doc.setFont("helvetica","normal");doc.setFontSize(8.5);ink(p.ink);
    const lines=doc.splitTextToSize(v,contentW-5);
    for(const line of lines){if(y>H-M-8)newPage();doc.text("-",M,y);doc.text(line,M+4,y);y+=4.2;}y+=1;
  };
  // Header and identity
  doc.setFont("helvetica","bold");doc.setFontSize(7);ink(p.accent);doc.text("FOLIO  /  PROFESSIONAL PORTFOLIO",M,y);y+=13;
  const photo=await imageData(data.photoUrl);
  if(photo){try{doc.addImage(photo.data,photo.format,W-M-31,25,31,37,undefined,"FAST");}catch{/* photo is optional */}}
  const name=clean(data.name)||"Professional Profile";
  doc.setFont("helvetica","bold");doc.setFontSize(name.length>25?23:29);ink(p.ink);
  const nameLines=doc.splitTextToSize(name,photo?contentW-38:contentW);
  for(const line of nameLines){doc.text(line,M,y);y+=11;}
  if(data.headline){doc.setFont("helvetica","normal");doc.setFontSize(11);ink(p.accent);for(const line of doc.splitTextToSize(clean(data.headline),photo?contentW-38:contentW)){doc.text(line,M,y);y+=5.5;}}
  y+=2;
  const contacts=[data.email,data.phone,data.location,data.website,data.linkedin].map(clean).filter(Boolean);
  if(contacts.length){doc.setFont("helvetica","normal");doc.setFontSize(7.5);ink(p.muted);for(const line of doc.splitTextToSize(contacts.join("   |   "),contentW)){doc.text(line,M,y);y+=4;}}
  y+=4;
  if(data.summary){section("Profile");textBlock(data.summary,9,p.ink,false,contentW,4.6);}
  if(data.achievements?.length){section("Key achievements");data.achievements.forEach(bullet);}
  if(data.experience?.length){section("Professional experience");for(const item of data.experience){if(y>H-38)newPage();doc.setFont("helvetica","bold");doc.setFontSize(10);ink(p.ink);doc.text(clean(item.role||item.company),M,y);y+=5;doc.setFont("helvetica","bold");doc.setFontSize(8);ink(p.accent);doc.text(clean([item.company,item.dates].filter(Boolean).join("  |  ")),M,y);y+=5;if(item.description)textBlock(item.description,8.5,p.ink,false,contentW,4.2);}}
  if(data.projects?.length){section("Selected projects");for(const item of data.projects){if(y>H-35)newPage();doc.setFont("helvetica","bold");doc.setFontSize(9.5);ink(p.ink);doc.text(clean(item.name),M,y);y+=5;if(item.description)textBlock(item.description,8.5,p.ink,false,contentW,4.2);}}
  if(data.education?.length){section("Education");data.education.forEach(bullet);}
  if(data.skills?.length){section("Skills & expertise");const lines=doc.splitTextToSize(data.skills.map(clean).filter(Boolean).join("  •  "),contentW);doc.setFont("helvetica","normal");doc.setFontSize(8.5);ink(p.ink);for(const line of lines){if(y>H-M-8)newPage();doc.text(line,M,y);y+=4.5;}}
  if(data.courses?.length){section("Courses & professional development");data.courses.forEach(bullet);}
  // Consistent folio footer on every page
  for(let i=1;i<=page;i++){if(i>1)doc.setPage(i);doc.setDrawColor(p.muted[0],p.muted[1],p.muted[2]);doc.setLineWidth(.2);doc.line(M,H-12,W-M,H-12);doc.setFont("helvetica","normal");doc.setFontSize(7);ink(p.muted);doc.text("FOLIO BY GOMOGIE",M,H-7);doc.text(String(i),W-M,H-7,{align:"right"});}
  return doc.output("blob");
}
