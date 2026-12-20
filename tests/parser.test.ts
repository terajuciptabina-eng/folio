import { describe, expect, it } from "vitest";
import { parseCV } from "../src/parser";

describe("parseCV multi-format regression", () => {
  it("uses the verified candidate name and never emits a placeholder", () => {
    const result = parseCV("Professional Summary\nA senior professional with a long and detailed career background.", "Nur Atikah Rakman");
    expect(result.name).toBe("Nur Atikah Rakman");
    expect(result.slug).toBe("nur-atikah-rakman");
    expect(() => parseCV("Professional Summary\nA senior professional with a long and detailed career background.")).toThrow(/nama pemilik CV/i);
  });

  it("recognizes Malay headings and sections in a non-standard order", () => {
    const cv = [
      "NUR SYUHADA",
      "Kemahiran", "AutoCAD, Revit, Archicad",
      "Pengalaman Kerja", "Project Coordinator", "ABC Construction", "Jan 2021 - Present", "Managed project delivery and coordinated consultants.",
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
      "Work Experience", "Project Manager", "Alpha Sdn Bhd", "Jan 2020 - Dec 2021", "Delivered project milestones and managed stakeholders.",
      "[[FOLIO_PAGE_2]]",
      "Work Experience", "Senior Project Manager", "Beta Sdn Bhd", "Jan 2022 - Present", "Led multidisciplinary project teams and managed delivery."
    ].join("\n");
    const result = parseCV(cv, "Mohd Asyraf");
    expect(result.experience.length).toBeGreaterThanOrEqual(2);
    expect(result.experience.map(item => item.company).join(" ")).toContain("Beta Sdn Bhd");
  });
});
