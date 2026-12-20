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
      // A previous failed request must not leave a permanently pending script element.
      existing.remove();
    }
    const script=document.createElement("script");
    script.setAttribute(attribute,"true");
    const timeout=window.setTimeout(()=>{script.remove();reject(new Error("PDF rendering library timed out. Check your connection and try again."));},20000);
    script.onload=()=>{window.clearTimeout(timeout);script.dataset.loaded="true";resolve();};
    script.onerror=()=>{window.clearTimeout(timeout);script.remove();reject(new Error("PDF rendering library failed to load. Check your connection and try again."));};
    script.src=src;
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

/**
 * Export the existing Digital CV element as it is currently rendered.
 * Do not clone it, inject alternate styles, or reconstruct its layout:
 * the on-screen DOM and computed CSS are the sole source of truth.
 */
export async function createPortfolioPdf(preview:HTMLElement):Promise<Blob>{
  if(!preview?.isConnected)throw new Error("The Digital CV preview is not available.");
  await loadLibraries();
  await document.fonts.ready;
  const canvas=await window.html2canvas!(preview,{
    backgroundColor:null,
    scale:2,
    useCORS:true,
    allowTaint:false,
    logging:false,
    scrollX:window.scrollX,
    scrollY:window.scrollY
  });
  if(!canvas.width||!canvas.height)throw new Error("The Digital CV could not be rendered.");
  const doc=new window.jspdf!.jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
  // Keep the exact captured proportions. Page breaks only crop the rendered
  // image; they never reflow, resize, or restyle the Digital CV content.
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
}
