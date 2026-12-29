import { describe, expect, it } from "vitest";
import { alignImageExperienceDates, extractImageCVName, parseCV } from "./parser";

describe("raster CV OCR extraction", () => {
  it("extracts the owner's Malaysian name when the role follows on the same OCR line", async () => {
    expect(extractImageCVName("PUTERI NOOR HASHIMAH BINTI MUALLI ACCOUNTANT\nTiara Sendayan, Labu, Negeri Sembilan")).toBe("Puteri Noor Hashimah Binti Mualli");
  });

  it("joins split OCR header name lines and uses title case for Binti", () => {
    const ocr = [
      "NUR AMALIEN 016-529 8976",
      "AIEYSA BINTI FAUZI amalienaieysa@gmail.com @",
      "REAL ESTATE MANAGEMENT",
      "SUMMARY"
    ].join("\n");
    expect(extractImageCVName(ocr)).toBe("Nur Amalien Aieysa Binti Fauzi");
  });

  it("keeps right-aligned employment dates with the matching role and company", () => {
    const source = [
      "PUTERI NOOR HASHIMAH BINTI MUALLI",
      "ACCOUNTANT",
      "Tiara Sendayan, Labu, Negeri Sembilan | puterishima1@gmail.com",
      "SUMMARY",
      "Diploma in Logistics graduate with hands on internship experience in accounting. I am a fast learner, highly adaptable, and passionate about developing my skills in accounting and finance.",
      "PROFESSIONAL EXPERIENCE",
      "Account Executive - AQA Corporate  July 2026 - Sept 2026",
      "Handled full set of accounts including AP, AR & GL.",
      "Prepared bank reconciliation, journal entries & monthly closing.",
      "Prepared financial reports and management accounts.",
      "Managed client accounts and accounting documentation.",
      "Account Receivable - Account Officer Berjaya Times Square Hotel  July 2025 - Jun 2026",
      "Recorded customer payments and updated AR aging reports accurately.",
      "Followed up on outstanding balances and maintained effective communication with clients.",
      "Supported daily reconciliation of receipts and bank deposits.",
      "Service Crew - Banana Bro, Gombak  July 2022 - Aug 2023",
      "Conducted daily stock checks and restocking.",
      "Assisted with kitchen flow coordination during peak hours.",
      "Sale Assistant - Percetakan Selaseh  Jan 2022 - June 2022",
      "Supported printing processes and assisted with machine handling.",
      "Sales Supervisor - Agoh Marketing Sdn Bhd  December 2019 - June 2020",
      "Promoted and demonstrated products to customers."
    ].join("\n");
    const result = parseCV(source, "PUTERI NOOR HASHIMAH BINTI MUALLI");
    expect(result.experience).toHaveLength(5);
    expect(result.location).toBe("Tiara Sendayan, Labu, Negeri Sembilan");
    expect(result.email).toBe("puterishima1@gmail.com");
    expect(result.experience[0]).toMatchObject({ role: "Account Executive", company: "AQA Corporate", dates: "July 2026 - Sept 2026" });
    expect(result.experience[0].description).toContain("bank reconciliation");
    expect(result.experience[1].dates).toBe("July 2025 - Jun 2026");
    expect(result.experience[2]).toMatchObject({ role: "Service Crew", company: "Banana Bro, Gombak" });
    expect(result.experience[4]).toMatchObject({ role: "Sales Supervisor", company: "Agoh Marketing Sdn Bhd" });
  });
});


describe("image CV date-to-role alignment", () => {
  it("moves dates OCR reads beside bullet text back to the nearest matching job heading", () => {
    const lines = [
      "PROFESSIONAL EXPERIENCE",
      "Account Executive - AQA Corporate",
      "Handled full set of accounts including AP, AR & GL.",
      "Prepared bank reconciliation, journal entries & monthly July 2026 - Sept 2026",
      "closing.",
      "Prepared financial reports and management accounts.",
      "Managed client accounts and accounting documentation.",
      "Account Receivable - Account Officer Berjaya Times Square Hotel",
      "Recorded customer payments and updated AR aging",
      "reports accurately.",
      "Followed up on outstanding balances and maintained",
      "effective communication with clients. July 2025 -Jun 2026",
      "Supported daily reconciliation of receipts and bank",
      "deposits.",
      "Service Crew - Banana Bro, Gombak",
      "Conducted daily stock checks and restocking",
      "Assisted with kitchen flow coordination during peak hours Helped July 2022 - Aug 2023",
      "supervisors monitor material usage to minimize waste.",
      "Developed customer service and teamwork skills",
      "Sale Assistant - Percetakan Selaseh",
      "Supported printing processes and assisted with machine handling",
      "Prepared and packed printed documents for client delivery Jan 2022 - June 2022",
      "Maintained print quality and workflow efficiency",
      "Handled basic administrative tasks and order logs",
      "Gained exposure to small-scale inventory and delivery coordination",
      "Sales Supervisor - Agoh Marketing Sdn Bhd",
      "Promoted and demonstrated products to customers. December 2019 - June 2020",
      "Supported sales record keeping and simple cash handling."
    ];
    const aligned = alignImageExperienceDates(lines);
    const result = parseCV(["SUMMARY", "Diploma in Logistics graduate with hands on internship experience in accounting.", ...aligned].join("\n"), "PUTERI NOOR HASHIMAH BINTI MUALLI");
    expect(result.experience).toHaveLength(5);
    expect(result.experience.map(item => item.dates)).toEqual([
      "July 2026 - Sept 2026",
      "July 2025 -Jun 2026",
      "July 2022 - Aug 2023",
      "Jan 2022 - June 2022",
      "December 2019 - June 2020"
    ]);
    expect(result.experience[0].description).toContain("Prepared bank reconciliation");
    expect(result.experience[2].description).toContain("Helped supervisors monitor material usage");
  });
});
