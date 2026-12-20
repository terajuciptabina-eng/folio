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
    if (/^(professional experience|career history|education|skills|core capabilities|selected project experience|projects|software|credentials|contact)/i.test(line)) break;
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
  const nameLine = nameCandidates.find(l => /\b(BIN|BINTI)\b/i.test(l)) || nameCandidates[0] || lines.find(l => l.length <= 55 && !isContact(l)) || "Your Name";
  const name = clean(nameLine.replace(/\s+(BIN|BINTI)\s+/i, " $1 "));

  const headlineLine = lines.find(l =>
    l !== nameLine && l.length >= 8 && l.length <= 90 && !isContact(l) &&
    !/\b(CV|RESUME|CURRICULUM VITAE|@|linkedin)\b/i.test(l) &&
    /\b(BIM|ENGINEER|DESIGNER|DEVELOPER|MANAGER|ARCHITECT|CONSULTANT|LEADERSHIP|QUANTITY SURVEYOR|BUSINESS DEVELOPMENT|PROJECT DIRECTOR|CONSTRUCTION)\b/i.test(l)
  );
  const headline = headlineLine || "Professional Portfolio";
  const summary = section(text, ["Executive profile", "Professional summary", "Profile", "About me"]) ||
    lines.filter(l => l !== nameLine && l !== headline && !isContact(l) && l.length > 55).slice(0, 3).join(" ");

  const skillText = section(text, ["Core capabilities", "Skills", "Technical skills", "Software"]);
  const skills = [...new Set((skillText.match(/[A-Za-z][A-Za-z0-9+#./ -]{2,}/g) || []).map(clean).filter(x => x.length < 42))].slice(0, 16);

  const expMatch = text.match(/(?:professional experience|career history)([\s\S]*?)(?=\n\s*(?:education|core capabilities|skills|selected project experience|projects|credentials)\b|$)/i);
  const expLines = (expMatch?.[1] || "").split(/\r?\n/).map(clean).filter(Boolean);
  const experience: Portfolio["experience"] = [];
  for (let i = 0; i < expLines.length && experience.length < 8; i++) {
    const line = expLines[i];
    if (/\b(19|20)\d{2}\b/.test(line) && line.length < 100 && i > 0) {
      const prev = expLines[i - 1];
      if (prev.length > 2 && prev.length < 100)
        experience.push({ company: prev, role: "", dates: line, description: expLines.slice(i + 1, i + 3).join(" ") });
    }
  }

  const educationText = section(text, ["Education, credentials & software", "Education", "Qualifications"]);
  const education = educationText.split(/\r?\n/).map(clean).filter(x => x.length > 8).slice(0, 5);
  const projectText = section(text, ["Selected project experience", "Selected projects", "Projects"]);
  const projects = projectText.split(/\r?\n/).map(clean).filter(x => x.length > 8).slice(0, 8).map(name => ({ name, description: "" }));

  const upper = text.toLowerCase();
  const template: Portfolio["template"] =
    /executive cv|executive profile|director|executive|leadership|managing director|chief executive/.test(upper) ? "executive" :
    /designer|creative|artist|visual/.test(upper) ? "creative" :
    /software engineer|software developer|programming|javascript|python|full[- ]stack developer/.test(upper) ? "developer" :
    "professional";

  return { name, headline, email, phone, location: "", website, linkedin, summary, skills, experience, education, projects, sourceText: text, slug: slugify(name.split(/\s+/).slice(0, 2).join("-")), template };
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
