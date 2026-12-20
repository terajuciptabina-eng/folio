import { describe, expect, it } from "vitest";
import { normalizeHeaderNameSpacing, parseCV } from "../src/parser";

describe("parseCV multi-format regression", () => {
  it("uses the verified candidate name and never emits a placeholder", () => {
    const result = parseCV("Professional Summary\nA senior professional with a long and detailed career background.", "Nur Atikah Rakman");
    expect(result.name).toBe("Nur Atikah Rakman");
    expect(result.slug).toBe("nur-atikah-rakman");
    expect(() => parseCV("Professional Summary\nA senior professional with a long and detailed career background.")).toThrow(/nama pemilik CV/i);
  });

  it("rejoins letter-spaced names while preserving the spaces between words", () => {
    expect(normalizeHeaderNameSpacing("N U R  S Y U H A D A  ")).toBe("NUR SYUHADA");
    expect(normalizeHeaderNameSpacing("B I N T I  R O S L A N")).toBe("BINTI ROSLAN");
    expect(normalizeHeaderNameSpacing("MOHD ASYRAF REEZA")).toBe("MOHD ASYRAF REEZA");
  });

  it("repairs a split Nur name and formats an uppercase role as a professional title", () => {
    const cv = [
      "Professional Profile", "Experienced quantity surveying professional with a strong construction background.",
      "QUANTITY SURVEYOR"
    ].join("\n");
    const result = parseCV(cv, "NUR A TIKAH BT RAKMAN");
    expect(result.name).toBe("Nur Atikah BT Rakman");
    expect(result.headline).toBe("Quantity Surveyor");
  });

  it("keeps the next role and employer out of the previous job description", () => {
    const cv = [
      "Work Experience",
      "Assistant Quantity Surveyor",
      "Teraju CiptaBina Resources | Aug 2019 - Feb 2020",
      "Progress claims, site valuation and variation orders.",
      "Quantity Surveyor (Personel Mystep J41)",
      "Kementerian Pendidikan Malaysia | Feb 2020 - Present",
      "Contract management, tender documentation and final account."
    ].join("\n");
    const result = parseCV(cv, "Nur Atikah BT Rakman");
    expect(result.experience).toHaveLength(2);
    expect(result.experience[0].role).toBe("Assistant Quantity Surveyor");
    expect(result.experience[0].company).toBe("Teraju CiptaBina Resources");
    expect(result.experience[0].description).not.toContain("Personel Mystep");
    expect(result.experience[1].role).toBe("Quantity Surveyor (Personel Mystep J41)");
  });

  it("recognizes Current position when it follows an employer on the same line", () => {
    const cv = [
      "Professional Experience",
      "BAYAM GROUP Current position",
      "Senior Business Development Manager",
      "Develop and maintain business relationships within the construction sector.",
      "TERAJU CIPTABINA RESOURCES 2018 – Present",
      "Founder / Managing Director",
      "Founded and lead a construction resources business focused on construction services."
    ].join("\n");
    const result = parseCV(cv, "Mohd Asyraf Reeza Bin Mohd Rasli");
    expect(result.experience).toHaveLength(2);
    expect(result.experience[0].company).toBe("BAYAM GROUP");
    expect(result.experience[0].role).toBe("Senior Business Development Manager");
    expect(result.experience[0].dates).toBe("Current position");
    expect(result.experience[1].company).toBe("TERAJU CIPTABINA RESOURCES");
    expect(result.experience[1].role).toBe("Founder / Managing Director");
  });

  it("recognizes Malay headings and sections in a non-standard order", () => {
    const cv = [
      "NUR SYUHADA",
      "Kemahiran", "AutoCAD, Revit, Archicad",
      "Pengalaman Kerja", "Project Coordinator", "ABC Construction | Jan 2021 - Present", "Managed project delivery and coordinated consultants.",
      "Pendidikan", "Universiti Teknologi Malaysia", "Bachelor of Architecture",
      "Ringkasan", "Experienced built environment professional with strong project coordination background."
    ].join("\n");
    const result = parseCV(cv, "Nur Syuhada");
    expect(result.skills).toContain("AutoCAD");
    expect(result.experience).toHaveLength(1);
    expect(result.experience[0].company).toContain("ABC Construction");
    expect(result.education.join(" ")).toContain("Universiti Teknologi Malaysia");
    expect(result.summary).toContain("Experienced built environment professional");
  });

  it("keeps credentials out of education and does not promote references into profile text", () => {
    const cv = [
      "MOHD ASYRAF",
      "Profile", "Experienced construction professional with a record of delivering complex projects across multiple employers.",
      "Education", "Universiti Malaya", "Bachelor of Engineering",
      "Certifications", "Certified Project Management Professional",
      "References", "Ahmad bin Ali", "012-3456789"
    ].join("\n");
    const result = parseCV(cv, "Mohd Asyraf");
    expect(result.education.join(" ")).not.toContain("Certified Project Management");
    expect(result.skills).toContain("Certification: Certified Project Management Professional");
    expect(result.summary).not.toContain("Ahmad bin Ali");
    expect(result.name).toBe("Mohd Asyraf");
  });

  it("does not discard repeated section headings across a multi-page text stream", () => {
    const cv = [
      "MOHD ASYRAF",
      "Work Experience", "Project Manager", "Alpha Sdn Bhd | Jan 2020 - Dec 2021", "Delivered project milestones and managed stakeholders.",
      "[[FOLIO_PAGE_2]]",
      "Work Experience", "Senior Project Manager", "Beta Sdn Bhd | Jan 2022 - Present", "Led multidisciplinary project teams and managed delivery."
    ].join("\n");
    const result = parseCV(cv, "Mohd Asyraf");
    expect(result.experience.length).toBeGreaterThanOrEqual(2);
    expect(result.experience.map(item => item.company).join(" ")).toContain("Beta Sdn Bhd");
  });
});


describe("original supplied CV layout regressions", () => {
  it("extracts Nur Atikah's one-page two-column CV sections", () => {
    const cv = [
      "NUR ATIKAH BT RAKMAN", "QUANTITY SURVEYOR",
      "WORK EXPERIENCE", "Assistant Quantity Surveyor", "Teraju CiptaBina Resources | Aug 2019- Feb 2020",
      "Pembangunan Rumah 2 Tingkat, Presint 10, Putrajaya (RM1.5M)", "Extention of Time, Progress Report, Progress Claim, Site Valuation and Variation Order",
      "Quantity Surveyor (Personel Mystep J41)", "Kementerian Pendidikan Malaysia | Feb 2020- Present",
      "Contract Management, Tender Documentation, Variation Order, Interim Payment, Performance Guarantee Sum and Final Account",
      "PREVIOUS EDUCATION", "Universiti Teknologi Mara, Shah Alam", "Bachelor of Quantity Surveying (Hons)", "CGPA: 3.17",
      "Universiti Teknologi Mara, Perak", "Diploma in Quantity Surveying", "CGPA: 3.31",
      "ACHIEVEMENTS", "Dean's List Award (2015 & 2016)", "Top 15 best research in Quantity Surveying Research Innovation (2019)",
      "COURSES ATTENDED", "Product Idea Innovation Showcase (2018)", "Autodesk Revit Fundamental Workshop (2018)",
      "PERSONAL SKILL", "Highly motivated and eager to learn new things", "Excellent communication and verbal skill",
      "TECHNICAL SKILL", "Microsoft Office", "CONTACT", "Phone: 014-5240795", "Email: nuratikahrakman@gmail.com",
      "REFERENCE", "Mohd Asyraf Reeza Mohd Rasli", "Managing Director"
    ].join("\n");
    const result = parseCV(cv, "Nur Atikah Bt Rakman");
    expect(result.experience).toHaveLength(2);
    expect(result.experience[0].role).toContain("Assistant Quantity Surveyor");
    expect(result.education.join(" ")).toContain("Bachelor of Quantity Surveying");
    expect(result.achievements.join(" ")).toContain("Dean's List");
    expect(result.courses.join(" ")).toContain("Autodesk Revit");
    expect(result.summary).not.toContain("Mohd Asyraf");
    expect(result.email).toBe("nuratikahrakman@gmail.com");
  });

  it("extracts Mohd Asyraf's two-page executive CV with employer-first and date-first entries", () => {
    const cv = [
      "MOHD ASYRAF REEZA BIN MOHD RASLI",
      "Executive profile", "Construction, quantity surveying and BIM professional with 16+ years of experience spanning contract administration, commercial construction, BIM implementation and coordination, Archicad-based modelling, technical consulting, training and business development.",
      "Core capabilities", "BIM MANAGEMENT", "Implementation coordination BEP support clash detection", "BIM DESIGN & DELIVERY", "Archicad architecture structure MEP documentation",
      "Professional experience", "BAYAM GROUP", "Current position", "Senior Business Development Manager", "Develop and maintain business relationships within the construction and built-environment sector.",
      "TERAJU CIPTABINA RESOURCES 2018 – Present", "Founder / Managing Director", "Founded and lead a construction resources business focused on construction services, design consultancy, BIM-enabled capabilities and training.",
      "BIMSTUDIO SDN BHD", "January 2021 – December 2023", "Business Development Manager / BIM Manager & Coordinator", "Provided BIM consultancy, implementation support, project monitoring, templates and workforce upskilling.",
      "GRAPHISOFT", "January 2018 – December 2021", "Business Development Manager / BIM Implementation", "Coordinated product sales, services and BIM implementation.",
      "CAREER HISTORY", "Professional experience — continued", "MCT BERHAD", "January 2013 – 2018", "Quantity Surveyor / BIM Manager / BIM Coordinator", "Handled pre- and post-contract administration, tender reporting, feasibility studies, budgetary cost control and cash-flow monitoring.",
      "AMER AND ASSOCIATES (QS CONSULTANT)", "January 2010 – March 2013", "Contract Executive", "Supported contract administration, tender documentation, feasibility studies, budgetary cost control and project coordination.",
      "Selected project experience", "ONE CITY PHASE 3 | USJ 25", "LOD 100 BIM massing model.", "BIM delivery & technical scope", "Pre-construction: BEP preparation and conversion of 2D AutoCAD drawings into 3D virtual design models.",
      "Education, credentials & software", "Education: Bachelor in Quantity Surveying — Universiti Teknologi Malaysia; Diploma in Quantity Surveying — Polytechnic Malaysia.",
      "Credentials recorded in original CV: Graphisoft Certified BIM Manager (Archicad).", "Software: Archicad · Vico Office · CostX · Rhinoceros · Grasshopper · Twinmotion · Lumion · Microsoft Office."
    ].join("\n");
    const result = parseCV(cv, "Mohd Asyraf Reeza Bin Mohd Rasli");
    expect(result.experience.length).toBeGreaterThanOrEqual(6);
    expect(result.experience.map(item => item.company).join(" ")).toContain("BAYAM GROUP");
    expect(result.experience.map(item => item.company).join(" ")).toContain("MCT BERHAD");
    expect(result.projects.some(item => item.name.includes("ONE CITY"))).toBe(true);
    expect(result.education.join(" ")).toContain("Universiti Teknologi Malaysia");
    expect(result.education.join(" ")).not.toContain("Graphisoft Certified");
    expect(result.skills.join(" ")).toContain("Certification: Graphisoft Certified BIM Manager");
    expect(result.skills.join(" ")).toContain("Archicad");
  });

  it("extracts Nur Syuhada's three-page continuing chronology and education", () => {
    const cv = [
      "SUMMARY", "Dedicated and experienced professional with 11 years in customer service, supervision, and operations across food service, retail, and recreational industries.",
      "NUR SYUHADA BINTI ROSLAN", "sue89moi@gmail.com", "+6011-6092 7175", "YEARS OF EXPERIENCE", "11 years",
      "SKILLS", "Store Management & Supervision", "Cashier Operations & Cash Handling", "Sales & Marketing", "Administration & Scheduling", "Customer Service & Complaint Resolution",
      "EXPERIENCE", "Golf Caddie", "Glenmarie Golf & Country Club", "April 2025 – August 2025", "Assisted golfers with club selection, course strategy, and navigation.",
      "Golf Caddie", "Bukit Unggul Golf & Country Club", "February 2025 – March 2025", "Provided strategic advice on club selection and course management.",
      "Golf Caddie", "Tiara Melaka Golf & Country Club", "December 2024 – January 2025", "Guided golfers on course strategy and club choices.",
      "Supervisor", "Memang Meow", "2022 – 2023", "Managed daily operations, including cash handling, deposit preparation, and staff scheduling.",
      "Supervisor", "Azie Cafe", "2015 – 2016", "Oversaw shift operations, handling cash, deposits, and work schedules.",
      "Cashier", "Safeguards G4S Sdn Bhd", "2013 – 2014", "Monitored, checked, and accurately counted cash transactions.",
      "Audit Internal Team Member", "Western Digital", "2012 – 2013", "Prepared detailed audit reports on findings and process adherence.",
      "Allstar Staff", "Ayamas Shah Alam", "2012 – 2012", "Handled packaging and monitoring tasks in a fast-paced outlet environment.",
      "Operator", "Western Digital", "2009 – 2010", "Managed first-line assembly production, ensuring timely and accurate output.",
      "EDUCATION", "Certificate of Food Handler’s", "TMC Development PLT", "Sijil Pelajaran Malaysia (SPM)", "Sekolah Menengah Kebangsaan Kubang Kerian 1, Kota Bharu",
      "Penilaian Menengah Rendah (PMR)", "SMU(A) Amir Indera Petra, Kota Bharu, Kelantan", "Ujian Penilaian Sekolah Rendah (UPSR)", "Sekolah Kebangsaan Mentuan, Kota Bharu, Kelantan"
    ].join("\n");
    const result = parseCV(cv, "Nur Syuhada Binti Roslan");
    expect(result.experience.length).toBeGreaterThanOrEqual(8);
    expect(result.experience.map(item => item.company).join(" ")).toContain("Glenmarie Golf & Country Club");
    expect(result.experience.map(item => item.company).join(" ")).toContain("Western Digital");
    expect(result.education.join(" ")).toContain("Sijil Pelajaran Malaysia");
    expect(result.skills.join(" ")).toContain("Store Management");
    expect(result.email).toBe("sue89moi@gmail.com");
  });
});
