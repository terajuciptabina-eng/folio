type JsPdfDoc = {
  addPage():void;
  addImage(data:string,format:string,x:number,y:number,w:number,h:number,alias?:string,compression?:string):void;
  output(type:"blob"):Blob;
};
type JsPdfCtor = new (options:any)=>JsPdfDoc;
type Html2Canvas = (element:HTMLElement,options:any)=>Promise<HTMLCanvasElement>;
declare global { interface Window { jspdf?: { jsPDF: JsPdfCtor }; html2canvas?: Html2Canvas } }

function loadScript(src:string,attribute:string):Promise<void>{
  return new Promise((resolve,reject)=>{
    const existing=document.querySelector<HTMLScriptElement>(`script[${attribute}]`);
    if(existing){
      if(existing.dataset.loaded==="true"){resolve();return;}
      existing.addEventListener("load",()=>resolve(),{once:true});
      existing.addEventListener("error",()=>reject(new Error("PDF rendering library failed to load.")),{once:true});
      return;
    }
    const script=document.createElement("script");
    script.setAttribute(attribute,"true");
    script.src=src;
    script.onload=()=>{script.dataset.loaded="true";resolve();};
    script.onerror=()=>reject(new Error("PDF rendering library failed to load. Check your connection and try again."));
    document.head.appendChild(script);
  });
}
async function loadLibraries(){
  await Promise.all([
    window.jspdf?.jsPDF?Promise.resolve():loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.2/jspdf.umd.min.js","data-folio-jspdf"),
    window.html2canvas?Promise.resolve():loadScript("https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js","data-folio-html2canvas")
  ]);
  if(!window.jspdf?.jsPDF||!window.html2canvas)throw new Error("PDF renderer did not initialise. Please try again.");
}
export async function createPortfolioPdf(preview:HTMLElement):Promise<Blob>{
  if(!preview?.isConnected)throw new Error("The Digital CV preview is not available.");
  await loadLibraries();
  await document.fonts.ready;
  const clone=preview.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("a").forEach(a=>{a.removeAttribute("href");a.removeAttribute("target");});
  const host=document.createElement("div");
  host.setAttribute("aria-hidden","true");
  Object.assign(host.style,{position:"fixed",left:"-12000px",top:"0",width:"794px",height:"auto",overflow:"visible",zIndex:"-1",background:"#fff",pointerEvents:"none"});
  const style=document.createElement("style");
  style.textContent=`
    .folio-pdf-render{width:794px!important;max-width:none!important;min-width:794px!important;margin:0!important;padding:48px!important;border-radius:0!important;box-shadow:none!important;overflow:visible!important}
    .folio-pdf-render .live-hero{grid-template-columns:minmax(0,1.35fr) minmax(170px,.65fr)!important;min-height:440px!important}
    .folio-pdf-render .live-portrait{grid-row:auto!important;width:100%!important;max-width:280px!important}
    .folio-pdf-render .live-hero-copy{grid-row:auto!important}
    .folio-pdf-render .live-work-grid,.folio-pdf-render .live-edu-grid{grid-template-columns:repeat(2,minmax(0,1fr))!important}
    .folio-pdf-render .live-section-head{display:flex!important}
    .folio-pdf-render .live-contact{display:flex!important}
    .folio-pdf-render .live-preview-top,.folio-pdf-render .live-hero,.folio-pdf-render .live-stats,.folio-pdf-render .live-section-head,.folio-pdf-render .live-work-card,.folio-pdf-render .live-career-row,.folio-pdf-render .live-contact,.folio-pdf-render .live-preview-foot{break-inside:avoid!important}
  `;
  clone.classList.add("folio-pdf-render");
  host.append(style,clone);
  document.body.appendChild(host);
  try{
    const canvas=await window.html2canvas!(clone,{
      backgroundColor:null,scale:2,useCORS:true,allowTaint:false,
      logging:false,windowWidth:794,scrollX:0,scrollY:0,
      width:794,height:Math.ceil(clone.scrollHeight),
      onclone:(doc:Document)=>{
        const target=doc.querySelector(".folio-pdf-render") as HTMLElement|null;
        if(target){target.style.width="794px";target.style.minWidth="794px";target.style.maxWidth="none";}
      }
    });
    if(!canvas.width||!canvas.height)throw new Error("The Digital CV could not be rendered.");
    const doc=new window.jspdf!.jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
    const pageHeightPx=Math.floor(canvas.width*297/210);
    const pageCanvas=document.createElement("canvas");
    pageCanvas.width=canvas.width;
    const ctx=pageCanvas.getContext("2d");
    if(!ctx)throw new Error("Unable to prepare PDF pages.");
    let page=0;
    for(let top=0;top<canvas.height;top+=pageHeightPx){
      const sliceHeight=Math.min(pageHeightPx,canvas.height-top);
      pageCanvas.height=sliceHeight;
      ctx.clearRect(0,0,pageCanvas.width,pageCanvas.height);
      ctx.drawImage(canvas,0,top,canvas.width,sliceHeight,0,0,canvas.width,sliceHeight);
      if(page>0)doc.addPage();
      const image=pageCanvas.toDataURL("image/jpeg",0.96);
      const mmHeight=sliceHeight*210/canvas.width;
      doc.addImage(image,"JPEG",0,0,210,mmHeight,undefined,"FAST");
      page++;
    }
    const blob=doc.output("blob");
    if(blob.size<500)throw new Error("The PDF document is empty.");
    return blob;
  }finally{
    host.remove();
  }
}
