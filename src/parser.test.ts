import { describe, expect, it } from "vitest";
import { parseCV } from "./parser";

describe("CV section isolation", () => {
  it("keeps education, work experience and extracurricular records in their own sections", () => {
    const source = [
      "PROFESSIONAL PROFILE",
      "Work Experiences Abdul Rahman Richard Architect",
      "EDUCATION",
      "Bachelor Science in Architecture (Hons.) Universiti Putra Malaysia 2019 - present",
      "Diploma in Architecture Politeknik Merlimau Melaka 2014 - 2017",
      "Sijil Pelajaran Malaysia (SPM) SMK Paduka Tuan, Segamat WORK EXPERIENCES Abdul Rahman Richard Architect",
      "2017 - 2019",
      "Technical Assistant",
      "Cadangan Membina, Menyiapkan Dan Menyelenggara Hospital Universiti Malaysia Sabah.",
      "EXTRA - CURRICULAR KLAF 2019 Design Competition Participant",
      "AWARDS/ ACHIEVEMENTS Bronze Award 2017",
      "SKILLS",
      "Manual Sketching, AutoCAD, Revit"
    ].join("\n");

    const result = parseCV(source, "Mohd Aliff Zulhans BIN Johari");
    expect(result.headline).not.toMatch(/work experiences/i);
    expect(result.education.join(" ")).toMatch(/Sijil Pelajaran Malaysia/i);
    expect(result.education.join(" ")).not.toMatch(/Technical Assistant|Hospital Universiti|Work Experiences/i);
    expect(result.experience).toHaveLength(1);
    expect(result.experience[0].role).toMatch(/Technical Assistant/i);
    expect(result.experience[0].description).toMatch(/Hospital Universiti/i);
    expect(result.experience[0].description).not.toMatch(/K L A F|Bronze Award/i);
    expect(result.achievements.join(" ")).toMatch(/Bronze Award/i);
  });
});
