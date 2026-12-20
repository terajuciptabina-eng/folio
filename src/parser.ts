import type { Portfolio } from "./types";

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const section = (text: string, headings: string[]) => {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(l => headings.some(h => l.trim().toLowerCase() === h.toLowerCase()));
  if (start < 0) return "";
  const out: string[] = [];
  for (let i=start+1;i<lines.length;i++) {
    if (/^(professional experience|career history|education|skills|core capabilities|selected project experience|projects|software|credentials)/i.test(lines[i].trim())) break;
    if (lines[i].trim()) out.push(lines[i].trim());
  }
  return out.join("\n");
};
const slugify = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") || "my-portfolio";

export function parseCV(text: string): Portfolio {
  const lines = text.split(/\r?\n/).map(clean).filter(Boolean);
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || "";
  const phone = text.match(/(?:\+?\d[\d\s().-]{7,}\d)/)?.[0]?.trim() || "";
  const linkedin = text.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/[^\s|]+/i)?.[0] || "";
  const website = text.match(/(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+\.[a-z]{2,}(?:\/[a-z0-9._~:/?#\[\]@!$&'()*+,;=%-]*)?/i)?.[0] || "";
  const nameLine = lines.find(l => /^[A-Z][A-Z .'-]{4,}$/.test(l) && !/^(EXECUTIVE CV|CURRICULUM VITAE|RESUME)$/i.test(l)) || lines[0] || "Your Name";
  const name = nameLine.replace(/\s+(BIN|BINTI)\s+/i, " $1 ");
  const headline = lines.find(l => /BIM|ENGINEER|DESIGN|DEVELOP|MANAGER|ARCHITECT|CONSULTANT|MARKETING|FINANCE|LEADERSHIP/i.test(l) && l.length < 120 && l !== nameLine) || "Professional Portfolio";
  const summary = section(text, ["Executive profile","Professional summary","Profile","About me"]) || lines.slice(2,7).join(" ");
  const skillText = section(text, ["Core capabilities","Skills","Technical skills","Software"]) || "";
  const skills = [...new Set((skillText.match(/[A-Za-z][A-Za-z0-9+#./ -]{2,}/g) || []).map(clean).filter(x => x.length < 42))].slice(0,16);
  const expStart = Math.max(text.toLowerCase().indexOf("professional experience"), text.toLowerCase().indexOf("career history"));
  const expText = expStart >= 0 ? text.slice(expStart) : "";
  const expLines = expText.split(/\r?\n/).map(clean).filter(Boolean);
  const experience: Portfolio["experience"] = [];
  for (let i=0;i<expLines.length && experience.length<8;i++) {
    const line=expLines[i];
    if (/\b(19|20)\d{2}\b/.test(line) && line.length < 100 && i>0) {
      const prev=expLines[i-1];
      if (prev.length>2 && prev.length<100 && !/^(professional experience|career history)/i.test(prev))
        experience.push({company:prev,role:"",dates:line,description:expLines.slice(i+1,i+3).join(" ")});
    }
  }
  const educationText = section(text, ["Education, credentials & software","Education","Qualifications"]) || "";
  const education = educationText.split(/\r?\n/).map(clean).filter(x=>x.length>8).slice(0,5);
  const projectText = section(text, ["Selected project experience","Selected projects","Projects"]) || "";
  const projects = projectText.split(/\r?\n/).map(clean).filter(x=>x.length>8).slice(0,8).map(name=>({name,description:""}));
  const template: Portfolio["template"] = /developer|software|programming|javascript|python/i.test(text) ? "developer" : /designer|creative|artist|architect|visual/i.test(text) ? "creative" : /director|executive|leadership|managing director|chief/i.test(text) ? "executive" : "professional";
  return {name,headline,email,phone,location:"",website,linkedin,summary,skills,experience,education,projects,sourceText:text,slug:slugify(name.split(/\s+/).slice(0,2).join("-")),template};
}

export async function readCV(file: File): Promise<string> {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    const pdf = await pdfjs.getDocument({data: await file.arrayBuffer()}).promise;
    const pages: string[] = [];
    for (let i=1;i<=pdf.numPages;i++) {
      const page=await pdf.getPage(i), content=await page.getTextContent();
      pages.push(content.items.map(item => "str" in item ? item.str : "").join(" "));
    }
    return pages.join("\n");
  }
  if (file.name.toLowerCase().endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({arrayBuffer: await file.arrayBuffer()});
    return result.value;
  }
  throw new Error("Please upload a PDF or DOCX CV.");
}