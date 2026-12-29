import type { Portfolio } from "./types";

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

// Some designed PDFs encode a name as individually spaced glyphs
// (for example "N U R  S Y U H A D A"). Preserve the wider gaps between
// words while joining the letters inside each word.
export const normalizeHeaderNameSpacing = (value: string) => {
  const raw = value.trim();
  if (!/(?:^|\s)(?:\p{L}\s+){2,}\p{L}/u.test(raw)) return clean(raw);
  return raw.split(/\s{2,}/).map(part => part.replace(/\s+/g, "")).filter(Boolean).join(" ");
};

const isContact = (s: string) => /@|linkedin\.com|\+?\d[\d\s().-]{7,}\d/i.test(s);
const slugify = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "my-portfolio";

// Repair a PDF text-extraction split in common compound given names without
// changing genuine middle initials or surname boundaries.
export const normalizePersonName = (value: string) => {
  const words = clean(value).split(" ").filter(Boolean);
  for (let i = 0; i < words.length - 2; i++) {
    if (/^nur$/i.test(words[i]) && /^[a-z]$/i.test(words[i + 1]) && /^[a-z]/i.test(words[i + 2])) {
      words.splice(i + 1, 2, words[i + 1] + words[i + 2]);
    }
  }
  // Use standard title case for Malay patronymics: "Binti", not "BINTI".
  return words.map(word =>
    word.toLowerCase().replace(/(^|[-'])\p{L}/gu, match => match.toUpperCase())
  ).join(" ");
};

const formatProfessionalTitle = (value: string) => value
  .toLowerCase()
  .replace(/\b(bim|cad|it|hr|qa|qc|m&e|hvac|cfo|ceo)\b/gi, token => token.toUpperCase())
  .replace(/(^|[\s/&(-])([\p{L}])/gu, (_match, separator, letter) => separator + letter.toUpperCase());


const headingAliases: Record<string, string[]> = {
  summary: ["summary", "professional summary", "profile", "professional profile", "about", "about me", "career profile", "executive summary", "objective", "career objective", "ringkasan", "profil", "profil profesional", "tentang saya", "matlamat kerjaya"],
  experience: ["experience", "work experience", "work experiences", "professional experience", "employment history", "career history", "work history", "professional background", "employment experience", "pengalaman", "pengalaman kerja", "pengalaman profesional", "sejarah pekerjaan"],
  skills: ["skills", "key skills", "core skills", "technical skills", "technical skill", "personal skill", "personal skills", "core competencies", "competencies", "areas of expertise", "expertise", "core capabilities", "strengths", "software", "technical proficiency", "bim delivery & technical scope", "technical scope", "kemahiran", "kemahiran utama", "kemahiran teknikal", "kompetensi", "kepakaran"],
  education: ["education", "previous education", "educational background", "academic background", "qualifications", "academic qualifications", "education and qualifications", "education, credentials & software", "pendidikan", "kelayakan akademik", "latar belakang pendidikan"],
  projects: ["projects", "selected projects", "project experience", "selected project experience", "portfolio", "key projects", "projek", "projek terpilih", "portfolio projek"],
  certifications: ["certifications", "certificates", "licenses", "licences", "professional certifications", "credentials", "certification", "pensijilan", "lesen profesional", "kelayakan profesional"],
  courses: ["courses attended", "courses", "workshops", "professional development", "kursus", "latihan", "bengkel"],
  languages: ["languages", "language proficiency", "bahasa", "penguasaan bahasa"],
  achievements: ["achievements", "awards", "honours", "honors", "awards and achievements", "awards/achievements", "awards/ achievements", "extra-curricular", "extra - curricular", "extra curricular", "extra-curricular activities", "co-curricular", "pencapaian", "anugerah", "pengiktirafan"],
  ignored: ["contact", "contact details", "reference", "references", "referees", "personal details", "hubungi", "maklumat peribadi", "rujukan", "pengadil"]
};
const normalHeading = (s: string) => clean(s).toLowerCase().replace(/[:|•·]/g, "").replace(/\s+/g, " ").trim();
const headingKind = (line: string) => {
  const n = normalHeading(line);
  for (const [kind, aliases] of Object.entries(headingAliases)) if (aliases.includes(n)) return kind;
  return "";
};
function collectSections(lines: string[]) {
  const result: Record<string, string[]> = {};
  let current = "";
  const headingNames = Object.entries(headingAliases).flatMap(([kind, aliases]) => aliases.map(alias => ({ kind, alias }))).sort((a, b) => b.alias.length - a.alias.length);
  const splitHeading = (line: string) => {
    for (const entry of headingNames) {
      const escaped = entry.alias.split(/\s+/).map(part => part.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&")).join("\\s+");
      const match = new RegExp("(^|\\s)(" + escaped + ")(?=$|\\s|:)", "i").exec(line);
      if (!match) continue;
      const headingText = match[2];
      if (match.index > 0 && headingText !== headingText.toUpperCase()) continue;
      const startAt = match.index + match[1].length;
      return { before: line.slice(0, startAt).trim(), kind: entry.kind, after: line.slice(startAt + headingText.length).replace(/^[:\s]+/, "").trim() };
    }
    return null;
  };
  for (const raw of lines) {
    const line = clean(raw);
    if (!line) continue;
    if (/^\[\[FOLIO_COLUMN_\d+\]\]$/.test(line)) { current = ""; continue; }
    const exactHeading = headingKind(line);
    if (exactHeading) { current = exactHeading; result[current] ||= []; continue; }
    if (/^credentials recorded in original CV:/i.test(line)) { (result.education ||= []).push(line); continue; }
    const embedded = splitHeading(line);
    if (embedded) {
      if (embedded.before && current) (result[current] ||= []).push(embedded.before);
      current = embedded.kind; result[current] ||= [];
      if (embedded.after) result[current].push(embedded.after);
      continue;
    }
    if (/^(references available upon request|referees available upon request)$/i.test(line)) { current = ""; continue; }
    if (current && current !== "ignored") (result[current] ||= []).push(line);
  }
  return result;
}
const stripBullet = (s: string) => clean(s.replace(/^[•●▪◦‣*-]\s*/, ""));
const dateRange = /(?:(?:\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+)?(?:19|20)\d{2}|\d{1,2}[/. -](?:19|20)?\d{2})\s*(?:[-–—]|to)\s*(?:present|current|now|(?:(?:\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+)?(?:19|20)\d{2}|\d{1,2}[/. -](?:19|20)?\d{2}))/i;
const isDateLine = (s: string) => dateRange.test(s) && s.length < 90;
const isLikelyHeading = (s: string) => Boolean(headingKind(s));
const isBullet = (s: string) => /^[•●▪◦‣*-]\s*/.test(s);
const looksLikeRole = (s: string) => /\b(manager|supervisor|director|executive|assistant|officer|specialist|coordinator|administrator|engineer|developer|designer|consultant|teacher|lecturer|analyst|cashier|operator|caddie|intern|technician|nurse|chef|sales|marketing|accountant|receivable|crew|surveyor|leader|associate|representative|team member|staff)\b/i.test(s);

function parseExperience(lines: string[]): Portfolio["experience"] {
  const records: Portfolio["experience"] = [];
  const currentPositionPattern = /\bcurrent position\b/i;
  const isExperienceMarker = (line: string) => dateRange.test(line) || currentPositionPattern.test(clean(line));
  for (let i = 0; i < lines.length && records.length < 30; i++) {
    const line = clean(lines[i]);
    const match = dateRange.exec(line);
    const currentMatch = currentPositionPattern.exec(line);
    if (!match && !currentMatch) continue;
    const dates = match ? match[0].trim() : "Current position";
    const markerIndex = match ? match.index : currentMatch!.index;
    const companyOnDateLine = clean(clean(line.slice(0, markerIndex)).replace(/[|,;–—-]+$/g, ""));
    const previous = i > 0 ? clean(lines[i - 1]) : "";
    const previousTwo = i > 1 ? clean(lines[i - 2]) : "";
    const next = i + 1 < lines.length ? clean(lines[i + 1]) : "";
    let role = "";
    let company = companyOnDateLine;
    // Raster OCR often puts the role/company heading and the right-aligned date
    // on one visual row. Recover the explicit "Role - Company" structure.
    const headingParts = companyOnDateLine.split(/\s+[-–—]\s+/);
    if (headingParts.length === 2 && looksLikeRole(headingParts[0]) && headingParts[1].length > 1) {
      role = headingParts[0].trim();
      company = headingParts[1].trim();
    }

    if (previous && looksLikeRole(previous) && !isBullet(previous) && !isContact(previous)) role = previous;
    else if (!company && previous && !isExperienceMarker(previous) && !isLikelyHeading(previous) && !isBullet(previous) && !isContact(previous)) company = previous;

    if (!role && !companyOnDateLine && previous && previous.length < 100 && !looksLikeRole(previous) && !/[.!?]$/.test(previous) && previousTwo && looksLikeRole(previousTwo) && !isBullet(previousTwo)) role = previousTwo;
    if (!company && next && !looksLikeRole(next) && !isBullet(next) && !isContact(next) && !isLikelyHeading(next)) company = next;
    if (!role && next && looksLikeRole(next) && !isBullet(next)) role = next;

    const details: string[] = [];
    let nextDate = i + 1;
    while (nextDate < lines.length && !isExperienceMarker(lines[nextDate]) && !isLikelyHeading(lines[nextDate])) nextDate++;
    for (let j = i + 1; j < nextDate; j++) {
      const rawItem = clean(lines[j]);
      const following = j + 1 < lines.length ? clean(lines[j + 1]) : "";
      // A role immediately before the next dated employer belongs to the next record,
      // not to the preceding role's description.
      if (rawItem !== role && looksLikeRole(rawItem) && following && (isExperienceMarker(following) || (j + 2 < lines.length && isExperienceMarker(lines[j + 2])))) break;
      const item = stripBullet(rawItem);
      if (!item || item.length <= 8 || isContact(item)) continue;
      if (item === role || item === company || /^current position$/i.test(item)) continue;
      if (isBullet(rawItem) || !details.length) details.push(item);
      else details[details.length - 1] += " " + item;
    }
    if (role || company) records.push({
      role: role || company,
      company: company || "",
      dates,
      description: details.join(" • ").slice(0, 1600)
    });
  }
  return records;
}
export function parseCV(text: string, detectedName = ""): Portfolio {
  // Keep original spacing for name recovery: clean() collapses the double-space
  // word boundaries used by letter-spaced PDF headings/names.
  const rawLines = text.split(/\r?\n/).map(line => line.trim()).filter(line => Boolean(line) && !/^\[\[FOLIO_(?:PAGE|COLUMN)_\d+\]\]$/.test(line));
  const lines = rawLines.map(clean).filter(Boolean);
  const sections = collectSections(lines);
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || "";
  const phone = text.match(/(?:\+?\d[\d\s().-]{7,}\d)/)?.[0]?.trim() || "";
  const linkedin = text.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/[^\s|]+/i)?.[0] || "";
  const website = text.match(/(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+\.[a-z]{2,}(?:\/[a-z0-9._~:/?#\[\]@!$&'()*+,;=%-]*)?/i)?.[0] || "";
  const contactHeader = lines.slice(0, 14).find(line => (email && line.includes(email)) || (phone && line.includes(phone))) || "";
  const location = contactHeader.split(/[|•·]/).map(clean).find(part =>
    part && !/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(part) &&
    !/(?:https?:\/\/|www\.|linkedin\.com)/i.test(part) &&
    !/(?:\+?\d[\d\s().-]{7,}\d)/.test(part)
  ) || "";

  // parseCV deliberately does not guess a name from the whole document.
  // Reference contacts and referees can contain perfectly valid human names.
  const name = normalizePersonName(detectedName);
  if (!name || /^your name$/i.test(name)) throw new Error("Nama pemilik CV tidak dapat dikenal pasti dengan yakin. Sila pastikan nama calon dipaparkan dengan jelas pada bahagian atas CV.");

  // Never promote a wrapped skill bullet (e.g. "Cashier Operations &") into the profile headline.
  const beginsWithSectionHeading = (line: string) => {
    const value = line.trim().toLowerCase();
    return Object.values(headingAliases).flat().some(alias => {
      const heading = alias.toLowerCase();
      return value === heading || value.startsWith(heading + " ") || value.startsWith(heading + ":");
    });
  };
  const headlineCandidates = lines.filter(l =>
    l !== name && l.length >= 10 && l.length <= 90 && !isContact(l) &&
    !isBullet(l) && !isLikelyHeading(l) && !beginsWithSectionHeading(l) &&
    !/[&,/\\-]$/.test(l) &&
    !/^(skills|experience|education|summary|years of experience)\b/i.test(l) &&
    /\b(BIM|ENGINEER|DESIGNER|DEVELOPER|MANAGER|ARCHITECT|CONSULTANT|LEADERSHIP|QUANTITY SURVEYOR|BUSINESS DEVELOPMENT|PROJECT DIRECTOR|CONSTRUCTION|CUSTOMER SERVICE|OPERATIONS|SALES|MARKETING|ACCOUNTANT|TEACHER|NURSE)\b/i.test(l)
  );
  const summarySource = (sections.summary || []).join(" ");
  const roleHeadline = lines.find(l => /^QUANTITY SURVEYOR$/i.test(l.trim()) && !beginsWithSectionHeading(l)) || lines.find(l => /\b(SOFTWARE ENGINEER|SOFTWARE DEVELOPER|ARCHITECT|CIVIL ENGINEER|PROJECT MANAGER|ACCOUNTANT|TEACHER|LECTURER|NURSE)\b/i.test(l) && l.length <= 90 && l !== name && !beginsWithSectionHeading(l)) || "";
  const headline = formatProfessionalTitle(roleHeadline || headlineCandidates[0] ||
    (/customer service/i.test(summarySource) && /operations/i.test(summarySource) ? "Customer Service & Operations Professional" :
     /quantity surveying/i.test(summarySource) ? "Quantity Surveying Professional" :
     /construction/i.test(summarySource) ? "Construction Professional" :
     "Professional Portfolio"));

  // Only use content explicitly inside ABOUT / PROFILE / SUMMARY.
  // Never use the whole-document fallback: it pulls awards, courses and contacts
  // into the introduction when a PDF has multiple columns.
  const summary = (sections.summary || []).map(stripBullet).filter(x => x.length > 25).join(" ").slice(0, 900);
  const achievements = (sections.achievements || []).map(stripBullet).filter(x => x.length > 3).slice(0, 20);

  const skillLines: string[] = [];
  for (const raw of sections.skills || []) {
    const line = clean(raw);
    if (!line) continue;
    if (isBullet(line) || !skillLines.length || !/[&,/,-]\s*$/.test(skillLines[skillLines.length - 1]) && !/\b(?:and|or)\s*$/i.test(skillLines[skillLines.length - 1])) skillLines.push(stripBullet(line));
    else skillLines[skillLines.length - 1] += " " + line;
  }
  const softwareSkills = (sections.education || [])
    .filter(x => /^software:/i.test(x))
    .map(x => clean(x.replace(/^software:\s*/i, "")))
    .flatMap(line => line.split(/[·,;|]/).map(clean));
  const skillCandidates = [...skillLines.flatMap(line => line.split(/[,;|•]/).map(clean)), ...softwareSkills];
  const skills = [...new Set(skillCandidates.filter(line => line.length >= 2 && line.length <= 90 && !isLikelyHeading(line)))].slice(0, 30);

  let experience = parseExperience(sections.experience || []);
  if (!experience.length && lines.some(isDateLine)) experience = parseExperience(lines);

  const educationLines = (sections.education || []).filter(x => !/(credentials recorded in original CV:|^credentials:|^software:|^industry engagement:|^work experiences?\b|^employment history\b|^career history\b)/i.test(x)).map(stripBullet).filter(x => x.length > 4);
  const educationGroups: string[] = [];
  for (const line of educationLines) {
    if (/^(universiti|university|college|polytechnic|politeknik|institute|institut|school|sekolah|certificate|sijil|diploma|bachelor|master|phd|spm|pmr|upsr|stpm)\b/i.test(line) || !educationGroups.length) educationGroups.push(line);
    else educationGroups[educationGroups.length - 1] += " • " + line;
  }
  const education = educationGroups.slice(0, 8);
  const courses = [...new Set((sections.courses || []).map(stripBullet).filter(x => x.length > 3))].slice(0, 20);
  const projects = (sections.projects || []).map(stripBullet).filter(x => x.length > 5).slice(0, 12).map(name => ({ name, description: "" }));
  const credentials = [...(sections.certifications || []), ...(sections.education || []).filter(x => /^(credentials recorded in original CV:|credentials:)/i.test(x))].map(stripBullet).filter(x => x.length > 4);
  const languageSkills = (sections.languages || []).map(stripBullet).filter(x => x.length > 1);
  const enrichedSkills = [...new Set([...skills, ...credentials.map(x => "Certification: " + x.replace(/^credentials recorded in original CV:\s*/i, "")), ...languageSkills.map(x => "Language: " + x)])].slice(0, 35);

  const upper = text.toLowerCase();
  const template: Portfolio["template"] =
    /executive cv|executive profile|director|executive|leadership|managing director|chief executive/.test(upper) ? "executive" :
    /designer|creative|artist|visual/.test(upper) ? "creative" :
    /software engineer|software developer|programming|javascript|python|full[- ]stack developer/.test(upper) ? "developer" :
    "professional";

  return { name, photoUrl: "", headline, email, phone, location, website, linkedin, summary, achievements, skills: enrichedSkills, experience, education: education.slice(0, 20), courses, projects, sourceText: text, slug: slugify(name), template };
}


const looksLikePersonName = (value: string) => {
  const line = clean(value).replace(/[|•·]+/g, " ").replace(/\s+/g, " ");
  const words = line.split(" ");
  if (words.length < 2 || words.length > 6 || line.length > 72) return false;
  if (!words.every(word => /^[\p{L}][\p{L}'’-]*\.?$/u.test(word))) return false;
  const normalized = line.toLowerCase().replace(/[.]/g, "");
  const blocked = /\b(resume|curriculum|vitae|profile|professional|about|career|objective|summary|experience|education|qualification|skills|contact|reference|referee|achievement|course|attended|quantity|surveyor|engineer|manager|director|assistant|executive|technician|teacher|developer|designer|accountant|nurse|architect|consultant|officer|coordinator|company|resources|solutions|group|holdings|enterprise|corporation|limited|berhad|sdn|bhd|llp|university|college|school|department|ministry)\b/i;
  if (blocked.test(normalized)) return false;
  if (/^(mr|mrs|ms|miss|dr|prof)\b/i.test(normalized)) return false;
  return true;
};

/**
 * Extracts a candidate name only from the identity/header region of the first page.
 * This prevents a referee or contact name later in a two-column CV from becoming
 * the portfolio owner's name.
 */
export function extractImageCVName(extractedText: string): string {
  const lines = extractedText.split(/\r?\n/).map(clean).filter(Boolean).slice(0, 18);
  const stripContact = (value: string) => value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/ig, " ")
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, " ")
    .replace(/[|•·@]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // OCR frequently puts the first and last parts of a large name on separate
  // lines because the phone/email are aligned on the same header row.
  for (let i = 0; i < lines.length; i++) {
    const line = stripContact(lines[i]);
    const match = line.match(/\b([\p{L}][\p{L}'’-]+(?:\s+[\p{L}][\p{L}'’-]+){0,3}\s+(?:BIN|BINTI|BT)\.?\s+[\p{L}][\p{L}'’-]+)\b/iu);
    if (match) {
      let fullName = match[1];
      const preceding: string[] = [];
      for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
        const fragment = stripContact(lines[j]);
        if (!fragment || !looksLikePersonName(fragment)) continue;
        if (fragment.split(/\s+/).length > 3) continue;
        preceding.unshift(fragment);
      }
      if (preceding.length && (preceding.join(" ") + " " + fullName).split(/\s+/).length <= 6) {
        fullName = preceding.join(" ") + " " + fullName;
      }
      return normalizePersonName(fullName);
    }
  }

  // Fallback: inspect only the header lines and normalize OCR casing.
  for (const rawLine of lines) {
    const line = stripContact(rawLine);
    const candidate = line.match(/\b([\p{L}][\p{L}'’-]+(?:\s+[\p{L}][\p{L}'’-]+){1,5})\b/u)?.[1];
    if (candidate && looksLikePersonName(candidate)) return normalizePersonName(candidate);
  }
  return "";
}

export async function extractCVName(file: File, extractedText = ""): Promise<string> {
  if (/^image\//i.test(file.type) || /\.(png|jpe?g|webp|bmp|tiff?)$/i.test(file.name)) {
    return extractImageCVName(extractedText);
  }
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  if (isPdf) {
    const pdfjs = await import("pdfjs-dist");
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const page = await pdf.getPage(1);
    const content = await page.getTextContent();
    const pageTop = page.view[3];
    const pageHeight = Math.abs(page.view[3] - page.view[1]) || 800;
    const headerItems = content.items
      .filter((item): item is typeof item & { str: string; transform: number[]; width?: number } => "str" in item && "transform" in item)
      .map(item => ({ text: item.str.trim(), x: item.transform[4], y: pageTop - item.transform[5], size: Math.hypot(item.transform[0] || 0, item.transform[1] || 0) }))
      .filter(item => item.text && item.y >= -2 && item.y <= pageHeight * 0.9);
    const rows: { y: number; size: number; parts: { x: number; text: string }[] }[] = [];
    for (const item of headerItems) {
      let row = rows.find(candidate => Math.abs(candidate.y - item.y) <= 3);
      if (!row) { row = { y: item.y, size: item.size, parts: [] }; rows.push(row); }
      else row.size = Math.max(row.size, item.size);
      row.parts.push({ x: item.x, text: item.text });
    }
    const orderedRows = rows.sort((x, y) => x.y - y.y).map(row => ({
      y: row.y,
      size: row.size,
      text: normalizeHeaderNameSpacing(row.parts.sort((x, y) => x.x - y.x).map(part => part.text).join(" "))
    }));
    const candidates = orderedRows.map((row, index) => {
      const next = orderedRows[index + 1];
      const combined = next && Math.abs(next.y - row.y) <= Math.max(row.size, next.size) * 1.8
        ? clean(row.text + " " + next.text)
        : row.text;
      return { text: looksLikePersonName(combined) ? combined : row.text, size: row.size, y: row.y };
    }).filter(item => looksLikePersonName(item.text)).sort((x, y) => y.size - x.size || x.y - y.y);
    const candidate = candidates[0]?.text || "";
    if (candidate) return normalizePersonName(candidate);
    const fallback = extractedText.split(/\r?\n/).map(clean).filter(Boolean).filter(looksLikePersonName);
    return fallback[0] ? normalizePersonName(fallback[0]) : "";
  }
  if (file.name.toLowerCase().endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    const candidates = result.value.split(/\r?\n/).map(clean).filter(Boolean).slice(0, 20).filter(looksLikePersonName);
    return candidates[0] ? normalizePersonName(candidates[0]) : "";
  }
  return "";
}

export async function extractCVPhoto(file: File): Promise<string> {
  const candidates: { url: string; score: number }[] = [];
  const addImage = (source: CanvasImageSource, width: number, height: number, verticalBias = 0.5) => {
    if (width < 80 || height < 80 || width / height < 0.45 || width / height > 1.8) return;

    // PDF generators frequently embed empty black square XObjects as masks or
    // placeholders before the real portrait. Reject visually empty assets
    // before ranking by dimensions, otherwise a huge black mask wins.
    const sample = document.createElement("canvas");
    sample.width = 32; sample.height = 32;
    const sampleContext = sample.getContext("2d", { willReadFrequently: true });
    if (!sampleContext) return;
    try {
      sampleContext.drawImage(source, 0, 0, 32, 32);
      const pixels = sampleContext.getImageData(0, 0, 32, 32).data;
      let luminanceTotal = 0, luminanceSquaredTotal = 0, visiblePixels = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const luminance = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
        luminanceTotal += luminance;
        luminanceSquaredTotal += luminance * luminance;
        if (luminance > 22) visiblePixels++;
      }
      const count = pixels.length / 4;
      const average = luminanceTotal / count;
      const variance = luminanceSquaredTotal / count - average * average;
      if (average < 24 || visiblePixels / count < 0.08 || variance < 18) return;
    } catch {
      // Cross-origin or unsupported image sources are not safe to export.
      return;
    }

    const aspect = width / height;
    const portraitBonus = aspect >= 0.55 && aspect <= 0.9 ? 1.8 : aspect >= 0.9 && aspect <= 1.2 ? 1.1 : 0.7;
    const score = Math.min(width, height) * portraitBonus;
    const canvas = document.createElement("canvas");
    const side = Math.min(width, height);
    const sx = Math.max(0, (width - side) / 2), sy = Math.max(0, (height - side) * Math.max(0, Math.min(1, verticalBias)));
    const out = 480;
    canvas.width = out; canvas.height = out;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(source, sx, sy, side, side, 0, 0, out, out);
    candidates.push({ url: canvas.toDataURL("image/jpeg", 0.84), score });
  };

  // Raster CVs have no embedded image objects to extract. Detect the
  // portrait block in the header from its colour, texture and portrait shape.
  if (/^image\//i.test(file.type) || /\.(png|jpe?g|webp|bmp|tiff?)$/i.test(file.name)) {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height));
      const scanWidth = Math.max(1, Math.round(bitmap.width * scale));
      const scanHeight = Math.max(1, Math.round(bitmap.height * scale));
      const scan = document.createElement("canvas");
      scan.width = scanWidth; scan.height = scanHeight;
      const scanContext = scan.getContext("2d", { willReadFrequently: true });
      if (!scanContext) return "";
      scanContext.drawImage(bitmap, 0, 0, scanWidth, scanHeight);
      const pixels = scanContext.getImageData(0, 0, scanWidth, scanHeight).data;
      const stride = scanWidth + 1;
      const satIntegral = new Float64Array(stride * (scanHeight + 1));
      const grayIntegral = new Float64Array(stride * (scanHeight + 1));
      const graySqIntegral = new Float64Array(stride * (scanHeight + 1));
      for (let y = 1; y <= scanHeight; y++) {
        let satRow = 0, grayRow = 0, graySqRow = 0;
        for (let x = 1; x <= scanWidth; x++) {
          const offset = ((y - 1) * scanWidth + x - 1) * 4;
          const red = pixels[offset], green = pixels[offset + 1], blue = pixels[offset + 2];
          const high = Math.max(red, green, blue), low = Math.min(red, green, blue);
          const saturation = high ? (high - low) / high : 0;
          const gray = 0.299 * red + 0.587 * green + 0.114 * blue;
          satRow += saturation;
          grayRow += gray;
          graySqRow += gray * gray;
          const index = y * stride + x;
          satIntegral[index] = satIntegral[index - stride] + satRow;
          grayIntegral[index] = grayIntegral[index - stride] + grayRow;
          graySqIntegral[index] = graySqIntegral[index - stride] + graySqRow;
        }
      }
      const sumRect = (integral: Float64Array, x: number, y: number, width: number, height: number) => {
        const x2 = x + width, y2 = y + height;
        return integral[y2 * stride + x2] - integral[y * stride + x2] -
          integral[y2 * stride + x] + integral[y * stride + x];
      };
      let best: { x: number; y: number; width: number; height: number; score: number } | null = null;
      // CV portraits vary widely: rectangular headshots, circular portraits,
      // and photos placed in either header column. Search larger windows so
      // the detector scores the complete portrait instead of a saturated patch.
      // Portraits can be small circular headshots on pale backgrounds. The
      // previous saturation-heavy, large-window scan preferred coloured sidebars
      // and missed low-saturation photos entirely.
      const widthFractions = [0.10, 0.12, 0.14, 0.16, 0.18, 0.20, 0.22, 0.24, 0.26];
      const heightFractions = [0.09, 0.11, 0.13, 0.15, 0.17, 0.19, 0.21, 0.23, 0.25];
      for (const widthFraction of widthFractions) {
        for (const heightFraction of heightFractions) {
          const candidateWidth = Math.round(scanWidth * widthFraction);
          const candidateHeight = Math.round(scanHeight * heightFraction);
          const aspect = candidateWidth / candidateHeight;
          if (aspect < 0.55 || aspect > 1.45) continue;
          for (let y = Math.round(scanHeight * 0.005); y + candidateHeight < scanHeight * 0.31; y += Math.max(4, Math.round(scanHeight * 0.004))) {
            for (let x = Math.round(scanWidth * 0.005); x + candidateWidth < scanWidth * 0.995; x += Math.max(4, Math.round(scanWidth * 0.004))) {
              const area = candidateWidth * candidateHeight;
              const saturation = sumRect(satIntegral, x, y, candidateWidth, candidateHeight) / area;
              const mean = sumRect(grayIntegral, x, y, candidateWidth, candidateHeight) / area;
              const variance = Math.max(0, sumRect(graySqIntegral, x, y, candidateWidth, candidateHeight) / area - mean * mean);
              const deviation = Math.sqrt(variance);
              if (deviation < 9) continue;
              const areaBonus = Math.min(1, area / (scanWidth * scanHeight * 0.025));
              const textureScore = Math.min(1, deviation / 70);
              const colourScore = Math.min(1, saturation / 0.20);
              const centerX = (x + candidateWidth / 2) / scanWidth;
              const centerY = (y + candidateHeight / 2) / scanHeight;
              // CV headshots are commonly aligned to either outer edge of the
              // header. Keep the right-hand layout supported as well as left.
              const edgeDistance = Math.min(centerX, 1 - centerX);
              const edgePrior = 0.72 + 0.28 * Math.exp(-Math.pow((edgeDistance - 0.13) / 0.17, 2));
              const headerPrior = 0.25 + 0.75 * Math.exp(-Math.pow((centerY - 0.12) / 0.19, 2));
              const aspectBonus = Math.max(0.78, 1 - Math.abs(aspect - 0.90) * 0.16);
              const score = (colourScore * 0.15 + textureScore * 0.60 + areaBonus * 0.25) * edgePrior * headerPrior * aspectBonus;
              if (!best || score > best.score) best = { x, y, width: candidateWidth, height: candidateHeight, score };
            }
          }
        }
      }
      if (best && best.score >= 0.25) {
        // Use the selected window centre rather than a colour centroid: pale
        // portraits have very little saturation, while dark sidebars can skew
        // colour centroids away from the actual face.
        // Locate skin-tone pixels in the header to centre the crop on the
        // face, including portraits with pale hijabs and white circular frames.
        let skinX = 0, skinY = 0, skinCount = 0;
        let skinMinX = scanWidth, skinMaxX = 0, skinMinY = scanHeight, skinMaxY = 0;
        // Restrict skin sampling to the detected portrait window. Scanning
        // the entire page header also picks up skin-like pixels in text/icons
        // and can expand the crop back to the size of the whole CV page.
        for (let y = best.y; y < best.y + best.height; y++) {
          for (let x = best.x; x < best.x + best.width; x++) {
            const offset = (y * scanWidth + x) * 4;
            const red = pixels[offset], green = pixels[offset + 1], blue = pixels[offset + 2];
            const skin = red > 55 && green > red * 0.38 && green < red * 0.98 &&
              blue > red * 0.20 && blue < green * 1.30 && red - green > 6 && green - blue > 2;
            if (!skin) continue;
            skinX += x; skinY += y; skinCount++;
            skinMinX = Math.min(skinMinX, x); skinMaxX = Math.max(skinMaxX, x);
            skinMinY = Math.min(skinMinY, y); skinMaxY = Math.max(skinMaxY, y);
          }
        }
        const hasFaceRegion = skinCount > Math.max(250, scanWidth * scanHeight * 0.001);
        const centerX = hasFaceRegion ? skinX / skinCount : best.x + best.width / 2;
        const centerY = hasFaceRegion ? skinY / skinCount : best.y + best.height / 2;
        const faceWidth = hasFaceRegion ? skinMaxX - skinMinX + 1 : best.width;
        const faceHeight = hasFaceRegion ? skinMaxY - skinMinY + 1 : best.height;
        const side = Math.max(1, Math.round(Math.max(faceWidth, faceHeight) * (hasFaceRegion ? 1.22 : 1.10)));
        const sourceSide = Math.round(side / scale);
        const left = Math.max(0, Math.min(bitmap.width - sourceSide, Math.round((centerX - side / 2) / scale)));
        const top = Math.max(0, Math.min(bitmap.height - sourceSide, Math.round((centerY - side / 2) / scale)));
        const crop = document.createElement("canvas");
        crop.width = 480;
        crop.height = 480;
        const cropContext = crop.getContext("2d");
        if (cropContext && sourceSide >= 80 && left >= 0 && top >= 0) {
          cropContext.drawImage(bitmap, left, top, sourceSide, sourceSide, 0, 0, 480, 480);
          addImage(crop, crop.width, crop.height);
        }
      }
    } finally {
      bitmap.close();
    }
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0]?.url || "";
  }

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

      // Scanned CV PDFs often contain the entire page as one large image XObject.
      // Treating that page image as a portrait produces exactly the wrong result:
      // a square crop of the whole CV appears in the portfolio hero. Render the
      // page and reuse the raster header detector so it isolates the actual face.
      try {
        const viewport = page.getViewport({ scale: 1.5 });
        const rendered = document.createElement("canvas");
        rendered.width = Math.round(viewport.width);
        rendered.height = Math.round(viewport.height);
        const renderContext = rendered.getContext("2d");
        if (renderContext) {
          await page.render({ canvasContext: renderContext, viewport }).promise;
          const blob = await new Promise<Blob | null>(resolve => rendered.toBlob(resolve, "image/png"));
          if (blob) {
            const pageImage = new File([blob], "folio-pdf-page.png", { type: "image/png" });
            const pagePortrait = await extractCVPhoto(pageImage);
            if (pagePortrait) return pagePortrait;
          }
        }
      } catch (renderError) {
        console.warn("Folio: rendered PDF portrait detection skipped.", renderError);
      }

      const ops = await page.getOperatorList();
      const imageOps = new Set([pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject]);
      for (let i = 0; i < ops.fnArray.length; i++) {
        if (!imageOps.has(ops.fnArray[i])) continue;
        const arg = ops.argsArray[i]?.[0];
        if (!arg) continue;
        // Some PDFs contain image-mask references that PDF.js never resolves.
        // Never let an optional portrait lookup block CV generation indefinitely.
        const image: any = await new Promise(resolve => {
          let settled = false;
          let timer: number;
          const finish = (value: any) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            resolve(value);
          };
          timer = window.setTimeout(() => finish(null), 900);
          try { page.objs.get(arg, (obj: any) => finish(obj)); } catch { finish(null); }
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


export function alignImageExperienceDates(inputLines: string[]): string[] {
  const lines = [...inputLines];
  for (let i = 0; i < lines.length; i++) {
    const line = clean(lines[i]);
    const match = dateRange.exec(line);
    if (!match) continue;
    const prefix = clean(line.slice(0, match.index));
    const isHeading = (value: string) => {
      const parts = value.split(/\s+[-–—]\s+/);
      return parts.length === 2 && parts[0].length < 65 && looksLikeRole(parts[0]) && value.length < 150;
    };
    if (isHeading(prefix)) continue;

    // In designed CVs the date is often vertically centered beside the bullet
    // list, not beside the job heading. Move it to the nearest preceding role
    // heading while preserving any bullet text on the OCR line.
    for (let j = i - 1; j >= Math.max(0, i - 9); j--) {
      const candidate = clean(lines[j]);
      if (isHeading(candidate) && !dateRange.test(candidate)) {
        lines[j] = candidate + "  " + match[0].trim();
        lines[i] = prefix;
        break;
      }
    }
  }
  return lines.filter(Boolean);
}

/**
 * OCR raster CVs at a high working resolution. Tesseract's line boxes are
 * re-ordered by visual position so dates in a right-hand column stay aligned
 * with the job heading on the same row.
 */
export async function readImageCV(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const maxDimension = 2800;
    const scale = Math.min(3, maxDimension / Math.max(bitmap.width, bitmap.height), Math.max(1, 1800 / bitmap.width));
    const width = Math.max(bitmap.width, Math.round(bitmap.width * scale));
    const height = Math.max(bitmap.height, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Unable to prepare this CV image for reading.");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);

    // Normalize contrast without aggressive thresholding that can erase thin fonts.
    const pixels = context.getImageData(0, 0, width, height);
    const data = pixels.data;
    for (let i = 0; i < data.length; i += 4) {
      const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const enhanced = Math.max(0, Math.min(255, (gray - 128) * 1.22 + 128));
      data[i] = data[i + 1] = data[i + 2] = enhanced;
    }
    context.putImageData(pixels, 0, 0);

    const { createWorker } = await import("tesseract.js");
    const worker = await createWorker("eng+msa");
    try {
      const result = await worker.recognize(canvas);
      const ocrLines = (result.data as any).lines as Array<{ text?: string; bbox?: { x0: number; y0: number; x1: number; y1: number } }> | undefined;
      if (ocrLines?.length) {
        const visualLines = ocrLines
          .filter(line => line.text?.trim() && line.bbox)
          .map(line => ({ text: clean(line.text || ""), ...line.bbox! }))
          .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
        const rows: Array<{ y: number; height: number; parts: typeof visualLines }> = [];
        for (const line of visualLines) {
          const lineHeight = Math.max(1, line.y1 - line.y0);
          let row = rows.find(candidate => Math.abs(candidate.y - line.y0) <= Math.max(8, Math.min(candidate.height, lineHeight) * 0.55));
          if (!row) {
            row = { y: line.y0, height: lineHeight, parts: [] };
            rows.push(row);
          }
          row.parts.push(line);
          row.y = Math.min(row.y, line.y0);
          row.height = Math.max(row.height, lineHeight);
        }
        const ordered = rows.sort((a, b) => a.y - b.y).map(row =>
          row.parts.sort((a, b) => a.x0 - b.x0).map(part => part.text).join("  ").trim()
        ).filter(Boolean);
        const text = alignImageExperienceDates(ordered).join("\n").trim();
        if (text.length >= 80) return text;
      }
      const fallback = result.data.text?.trim() || "";
      const alignedFallback = alignImageExperienceDates(fallback.split(/\r?\n/)).join("\n").trim();
      if (alignedFallback.length >= 80) return alignedFallback;
      throw new Error("Kandungan CV dalam gambar tidak dapat dibaca dengan jelas. Cuba gambar yang lebih tajam, lurus dan mempunyai pencahayaan yang baik.");
    } finally {
      await worker.terminate();
    }
  } finally {
    bitmap.close();
  }
}

export async function readCV(file: File): Promise<string> {
  if (/^image\//i.test(file.type) || /\.(png|jpe?g|webp|bmp|tiff?)$/i.test(file.name)) {
    return readImageCV(file);
  }
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages: string[] = [];
    let ocrWorker: any = null;
    try {
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      const page = await pdf.getPage(pageNo);
      const content = await page.getTextContent();
      const items = content.items.filter((item): item is typeof item & { str: string; transform: number[]; width?: number } => "str" in item && "transform" in item)
        .map(item => ({ text: item.str, x: item.transform[4], y: item.transform[5], width: Math.max(item.width || 0, item.str.length * 2) }))
        .filter(item => item.text.trim());
      const pageTextLength = items.reduce((total, item) => total + item.text.trim().length, 0);
      if (pageTextLength < 55) {
        if (!ocrWorker) {
          const { createWorker } = await import("tesseract.js");
          ocrWorker = await createWorker("eng+msa");
        }
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Unable to prepare this CV for reading.");
        await page.render({ canvasContext: context, viewport }).promise;
        const result = await ocrWorker.recognize(canvas);
        const recognized = result.data.text.trim();
        if (recognized) {
          pages.push("\n[[FOLIO_PAGE_" + pageNo + "]]\n[[FOLIO_COLUMN_1]]\n" + recognized);
          continue;
        }
      }
      const pageWidth = Math.abs(page.view[2] - page.view[0]) || 600;
      const pageHeight = Math.abs(page.view[3] - page.view[1]) || 800;
      const bandHeight = 12;
      const bandCount = Math.max(1, Math.ceil(pageHeight / bandHeight));
      const occupied = Array.from({ length: Math.ceil(pageWidth) }, () => new Set<number>());
      for (const item of items) {
        const left = Math.max(0, Math.floor(item.x)), right = Math.min(occupied.length - 1, Math.ceil(item.x + item.width));
        const band = Math.max(0, Math.min(bandCount - 1, Math.floor((pageHeight - item.y) / bandHeight)));
        for (let x = left; x <= right; x++) occupied[x].add(band);
      }
      const maxOccupiedBands = Math.max(2, Math.floor(bandCount * 0.12));
      const gutters: { start: number; end: number }[] = [];
      let gutterStart = -1;
      for (let x = Math.floor(pageWidth * 0.16); x < Math.ceil(pageWidth * 0.84); x++) {
        const isGutter = occupied[x].size <= maxOccupiedBands;
        if (isGutter && gutterStart < 0) gutterStart = x;
        if ((!isGutter || x === Math.ceil(pageWidth * 0.84) - 1) && gutterStart >= 0) {
          if (x - gutterStart >= Math.max(14, pageWidth * 0.025)) gutters.push({ start: gutterStart, end: x });
          gutterStart = -1;
        }
      }
      const splitPoints = gutters.map(g => (g.start + g.end) / 2).filter(x => {
        const left = items.filter(item => item.x + item.width / 2 < x);
        const right = items.filter(item => item.x + item.width / 2 >= x);
        const leftSpan = left.length ? Math.max(...left.map(item => item.x + item.width)) - Math.min(...left.map(item => item.x)) : 0;
        const rightSpan = right.length ? Math.max(...right.map(item => item.x + item.width)) - Math.min(...right.map(item => item.x)) : 0;
        const leftRows = new Set(left.map(item => Math.round(item.y / bandHeight))).size;
        const rightRows = new Set(right.map(item => Math.round(item.y / bandHeight))).size;
        return left.length >= 5 && right.length >= 5 &&
          leftSpan >= pageWidth * 0.12 && rightSpan >= pageWidth * 0.12 &&
          leftRows >= 5 && rightRows >= 5;
      });
      const columns: typeof items[] = [];
      if (splitPoints.length) {
        const bounds = [0, ...splitPoints.sort((a, b) => a - b), pageWidth + 1];
        for (let i = 0; i < bounds.length - 1; i++) {
          const column = items.filter(item => item.x + item.width / 2 >= bounds[i] && item.x + item.width / 2 < bounds[i + 1]);
          if (column.length) columns.push(column);
        }
      } else columns.push(items);
      const readColumn = (column: typeof items) => {
        const rows: { y: number; parts: { x: number; width: number; text: string }[] }[] = [];
        for (const item of column) {
          let row = rows.find(candidate => Math.abs(candidate.y - item.y) <= 2.5);
          if (!row) { row = { y: item.y, parts: [] }; rows.push(row); }
          row.parts.push({ x: item.x, width: item.width, text: item.text });
        }
        rows.sort((a, b) => b.y - a.y);
        return rows.map(row => {
          const parts = row.parts.sort((a, b) => a.x - b.x);
          const gaps = parts.slice(1).map((part, index) => part.x - (parts[index].x + parts[index].width)).filter(gap => gap > 0);
          const typicalGap = gaps.length ? gaps.slice().sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : 0;
          return parts.map((part, index) => {
            if (!index) return part.text;
            const previous = parts[index - 1];
            const gap = part.x - (previous.x + previous.width);
            const wordGap = Math.max(typicalGap * 1.65, Math.min(previous.width, part.width) * 0.48, 2.5);
            return (gap > wordGap ? "  " : " ") + part.text;
          }).join("").replace(/\s+/g, " ").trim();
        }).filter(Boolean);
      };
      // Preserve page-local column boundaries; the parser starts a fresh section context for each column.
      pages.push(columns.map((column, index) => "[[FOLIO_COLUMN_" + (index + 1) + "]]\n" + readColumn(column).join("\n")).filter(Boolean).join("\n"));
    }
    } finally {
      if (ocrWorker) await ocrWorker.terminate();
    }
    return pages.map((page, index) => page.startsWith("\n[[FOLIO_PAGE_") ? page : "\n[[FOLIO_PAGE_" + (index + 1) + "]]\n" + page).join("\n");
  }
  if (file.name.toLowerCase().endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return result.value;
  }
  throw new Error("Please upload a PDF or DOCX CV.");
}
