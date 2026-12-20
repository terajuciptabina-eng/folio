import type { Portfolio } from "./types";

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const isContact = (s: string) => /@|linkedin\.com|\+?\d[\d\s().-]{7,}\d/i.test(s);
const slugify = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "my-portfolio";

function section(text: string, headings: string[]) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(l => headings.some(h => l.trim().toLowerCase() === h.toLowerCase()));
  if (start < 0) return "";
  const out: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (/^(professional experience|career history|experience|education|skills|core capabilities|selected project experience|projects|software|credentials|contact)/i.test(line)) break;
    if (line) out.push(line);
  }
  return out.join("\n");
}

export function parseCV(text: string): Portfolio {
  const lines = text.split(/\r?\n/).map(clean).filter(Boolean);
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || "";
  const phone = text.match(/(?:\+?\d[\d\s().-]{7,}\d)/)?.[0]?.trim() || "";
  const linkedin = text.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/[^\s|]+/i)?.[0] || "";
  const website = text.match(/(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+\.[a-z]{2,}(?:\/[a-z0-9._~:/?#\[\]@!$&'()*+,;=%-]*)?/i)?.[0] || "";

  const nameCandidates = lines.filter(l =>
    /^[A-Z][A-Z .'-]{5,}$/.test(l) &&
    !/\b(CV|RESUME|CURRICULUM VITAE|EXECUTIVE PROFILE|PROFESSIONAL PROFILE)\b/i.test(l) &&
    !isContact(l) && l.split(/\s+/).length >= 2 && l.length <= 70
  );
  const binIndex = lines.findIndex(l =>
    /^[A-Z][A-Z .'-]{5,}$/.test(l) &&
    /\b(BIN|BINTI)\b/i.test(l) &&
    !/\b(CV|RESUME|CURRICULUM VITAE|EXECUTIVE PROFILE|PROFESSIONAL PROFILE)\b/i.test(l)
  );
  const binLine = binIndex >= 0 ? lines[binIndex] : "";
  const precedingNameLine = binIndex > 0 ? lines[binIndex - 1] : "";
  const joinedFullName = binLine && /^[A-Z][A-Z .'-]{5,}$/.test(precedingNameLine) &&
    !isContact(precedingNameLine) &&
    !/\b(CV|RESUME|CURRICULUM VITAE|EXECUTIVE PROFILE|PROFESSIONAL PROFILE)\b/i.test(precedingNameLine)
      ? [precedingNameLine, binLine].join(" ")
      : "";
  const nameLine = joinedFullName || nameCandidates.find(l => /\b(BIN|BINTI)\b/i.test(l)) || nameCandidates[0] || lines.find(l => l.length <= 55 && !isContact(l)) || "Your Name";
  const name = clean(nameLine.replace(/\s+(BIN|BINTI)\s+/i, " $1 "));

  const headlineLine = lines.find(l =>
    l !== nameLine && l.length >= 8 && l.length <= 90 && !isContact(l) &&
    !/\b(CV|RESUME|CURRICULUM VITAE|@|linkedin)\b/i.test(l) &&
    /\b(BIM|ENGINEER|DESIGNER|DEVELOPER|MANAGER|ARCHITECT|CONSULTANT|LEADERSHIP|QUANTITY SURVEYOR|BUSINESS DEVELOPMENT|PROJECT DIRECTOR|CONSTRUCTION)\b/i.test(l)
  );
  const headline = headlineLine || "Professional Portfolio";
  const summary = section(text, ["Summary", "Executive profile", "Professional summary", "Profile", "About me"]) ||
    lines.filter(l => l !== nameLine && l !== headline && !isContact(l) && l.length > 55).slice(0, 3).join(" ");

  const skillText = section(text, ["Core capabilities", "Skills", "Technical skills", "Software"]);
  const skills = [...new Set(skillText.split(/\\r?\\n/)
    .map(line => clean(line.replace(/^[•·▪*-]\\s*/, "")))
    .filter(line => line.length >= 3 && line.length <= 65 && !/^skills?$/i.test(line)))].slice(0, 16);

  const expText = section(text, ["Experience", "Professional experience", "Career history"]);
  const expLines = expText.split(/\\r?\\n/).map(clean).filter(Boolean);
  const datePattern = /^(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\\s+)?(?:19|20)\\d{2}\\s*[–—-]\\s*(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\\s+)?(?:19|20)\\d{2}$/i;
  const experience: Portfolio["experience"] = [];
  for (let i = 0; i < expLines.length && experience.length < 15; i++) {
    if (!datePattern.test(expLines[i])) continue;
    const role = expLines[i - 2] || "";
    const company = expLines[i - 1] || "";
    if (!role || !company) continue;
    const details: string[] = [];
    for (let j = i + 1; j < expLines.length && !datePattern.test(expLines[j]); j++) {
      const item = expLines[j].replace(/^[•·▪*-]\\s*/, "");
      if (item.length > 12) details.push(item);
    }
    experience.push({ role, company, dates: expLines[i], description: details.join(" ").slice(0, 900) });
  }

  const educationText = section(text, ["Education, credentials & software", "Education", "Qualifications"]);
  const education = educationText.split(/\\r?\\n/).map(clean).filter(x => x.length > 8 && !/^education$/i.test(x)).slice(0, 10);

  const projectText = section(text, ["Selected project experience", "Selected projects", "Projects"]);
  const projects = projectText.split(/\r?\n/).map(clean).filter(x => x.length > 8).slice(0, 8).map(name => ({ name, description: "" }));

  const upper = text.toLowerCase();
  const template: Portfolio["template"] =
    /executive cv|executive profile|director|executive|leadership|managing director|chief executive/.test(upper) ? "executive" :
    /designer|creative|artist|visual/.test(upper) ? "creative" :
    /software engineer|software developer|programming|javascript|python|full[- ]stack developer/.test(upper) ? "developer" :
    "professional";

  return { name, photoUrl: "", headline, email, phone, location: "", website, linkedin, summary, skills, experience, education, projects, sourceText: text, slug: slugify(name), template };
}


export async function extractCVPhoto(file: File): Promise<string> {
  const candidates: { url: string; score: number }[] = [];
  const addImage = (source: CanvasImageSource, width: number, height: number) => {
    if (width < 80 || height < 80 || width / height < 0.45 || width / height > 1.8) return;
    const score = Math.min(width, height) * (width / height >= 0.65 && width / height <= 1.25 ? 1.35 : 0.8);
    const canvas = document.createElement("canvas");
    const side = Math.min(width, height);
    const sx = Math.max(0, (width - side) / 2), sy = Math.max(0, (height - side) / 2);
    const out = 480;
    canvas.width = out; canvas.height = out;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(source, sx, sy, side, side, 0, 0, out, out);
    candidates.push({ url: canvas.toDataURL("image/jpeg", 0.84), score });
  };

  if (file.name.toLowerCase().endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, {
      convertImage: mammoth.images.imgElement(async image => ({ src: await image.read("base64").then((b64: string) => "data:" + image.contentType + ";base64," + b64) }))
    });
    const match = result.value.match(/<img[^>]+src="(data:image\/(?:png|jpeg|jpg|webp);base64,[^"]+)"/i);
    if (match) return match[1];
    return "";
  }

  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    const pdfjs = await import("pdfjs-dist");
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    for (let pageNo = 1; pageNo <= Math.min(pdf.numPages, 2); pageNo++) {
      const page = await pdf.getPage(pageNo);
      const ops = await page.getOperatorList();
      const imageOps = new Set([pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject]);
      for (let i = 0; i < ops.fnArray.length; i++) {
        if (!imageOps.has(ops.fnArray[i])) continue;
        const arg = ops.argsArray[i]?.[0];
        if (!arg) continue;
        const image: any = await new Promise(resolve => {
          try { page.objs.get(arg, (obj: any) => resolve(obj)); } catch { resolve(null); }
        });
        if (!image) continue;
        if (image.bitmap) {
          addImage(image.bitmap, image.width || image.bitmap.width, image.height || image.bitmap.height);
        } else if (image.data && image.width && image.height) {
          const canvas = document.createElement("canvas");
          canvas.width = image.width; canvas.height = image.height;
          const ctx = canvas.getContext("2d");
          if (!ctx) continue;
          try {
            const pixels = image.data instanceof Uint8ClampedArray ? image.data : new Uint8ClampedArray(image.data);
            ctx.putImageData(new ImageData(pixels, image.width, image.height), 0, 0);
            addImage(canvas, image.width, image.height);
          } catch { /* Ignore masks and unsupported image encodings. */ }
        }
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.url || "";
}

export async function readCV(file: File): Promise<string> {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const positioned = content.items
        .filter((item): item is typeof item & { str: string; transform: number[] } => "str" in item && "transform" in item)
        .map(item => ({ text: item.str, x: item.transform[4], y: item.transform[5] }))
        .filter(item => item.text.trim());
      positioned.sort((a, b) => Math.abs(b.y - a.y) > 2.5 ? b.y - a.y : a.x - b.x);
      const rows: { y: number; parts: { x: number; text: string }[] }[] = [];
      for (const item of positioned) {
        let row = rows.find(r => Math.abs(r.y - item.y) <= 2.5);
        if (!row) { row = { y: item.y, parts: [] }; rows.push(row); }
        row.parts.push({ x: item.x, text: item.text });
      }
      rows.sort((a, b) => b.y - a.y);
      pages.push(rows.map(row => row.parts.sort((a, b) => a.x - b.x).map(part => part.text).join(" ").replace(/\s+/g, " ").trim()).filter(Boolean).join("\n"));
    }
    return pages.join("\n\n");
  }
  if (file.name.toLowerCase().endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return result.value;
  }
  throw new Error("Please upload a PDF or DOCX CV.");
}
