/**
 * Run-time generation from a matter record: the right forms, the right attachments, the
 * right boxes, and a refusal (never a half-filled form) when anything is wrong.
 */
import { describe, expect, it } from "vitest";
import { attachments, formSet } from "../src/domain/derivations.js";
import { CATALOG } from "../src/forms/catalog.js";
import { els, kids, loadDocx, norm, paraText, referencedFooters, sha256 } from "../src/ooxml.js";
import { checkMatter, generate, preview, Refusal } from "../src/runtime/generate.js";
import { built, clone, docText, FIXTURES, loadMatter, para } from "./helpers.js";

const run = (formId: string, matter: unknown) => generate(CATALOG[formId], checkMatter(matter), built(formId));

const refusal = (fn: () => unknown): Refusal => {
  try { fn(); } catch (e) { if (e instanceof Refusal) return e; throw e; }
  throw new Error("expected a refusal");
};

const EXPECTED: Record<(typeof FIXTURES)[number], { forms: string[]; kept: string }> = {
  "petitioner-no-children-king": { forms: ["fl_divorce_200", "fl_divorce_201"], kept: "" },
  "petitioner-children-residential-snohomish": { forms: ["fl_divorce_200", "fl_divorce_201", "fl_all_family_140"], kept: "R" },
  "petitioner-limitations-supervised-pierce": { forms: ["fl_divorce_200", "fl_divorce_201", "fl_all_family_140"], kept: "ACR" },
  "respondent-limited-schedule-benton": { forms: ["fl_all_family_140"], kept: "AB" },
  "petitioner-all-attachments-kittitas": { forms: ["fl_divorce_200", "fl_divorce_201", "fl_all_family_140"], kept: "ABCR" },
};

describe("every fixture matter, every form it needs", () => {
  for (const name of FIXTURES) {
    const matter = loadMatter(name);
    const m = checkMatter(matter);

    it(`${name}: resolves the form set`, () => {
      expect(formSet(m).map((f) => f.formId)).toEqual(EXPECTED[name].forms);
    });

    for (const formId of EXPECTED[name].forms) {
      it(`${name} -> ${CATALOG[formId].plan.formNumber}: passes all three validation layers`, () => {
        const { document, receipt } = run(formId, matter);
        expect(receipt.validation.map((v) => [v.layer, v.ok, v.problems])).toEqual([
          ["content", true, []], ["fidelity", true, []], ["assertions", true, []],
        ]);
        if (formId === "fl_all_family_140") expect(receipt.attachmentsKept.join("")).toBe(EXPECTED[name].kept);
        expect(docText(document).join("\n")).not.toMatch(/\{[a-z0-9_]+\}|BLANK_LINE/);
      });
    }
  }
});

describe("content lands in the right place", () => {
  const pierce = loadMatter("petitioner-limitations-supervised-pierce");
  const king = loadMatter("petitioner-no-children-king");
  const benton = loadMatter("respondent-limited-schedule-benton");
  const kittitas = loadMatter("petitioner-all-attachments-kittitas");

  it("fills the caption: county, petitioner, respondent", () => {
    const t = docText(run("fl_divorce_201", pierce).document);
    expect(t).toContain("Superior Court of Washington, County of Pierce");
    expect(t).toContain("Jordan Lee Testperson");
    expect(t).toContain("Casey Testperson");
  });

  it("swaps the caption when the firm represents the respondent", () => {
    const t = docText(run("fl_all_family_140", benton).document);
    const pet = t.findIndex((x) => x.startsWith("Petitioner"));
    expect(t.slice(pet, pet + 6)).toContain("Casey Testperson");
    expect(t.indexOf("Casey Testperson")).toBeLessThan(t.indexOf("Jordan Lee Testperson"));
  });

  it("prints the case number when the clerk has assigned one", () => {
    expect(para(run("fl_divorce_200", pierce).document, "Case No.")).toBe("Case No. 26-3-01234-1");
  });

  it("keeps the official underlined blank when there is no case number yet", () => {
    const { document } = run("fl_divorce_200", king);
    expect(para(document, "Case No.")).toBe("Case No.");
    // the run after "No. " is the form's own underlined tab, as in the blank court form
    const xml = loadDocx(document).zip.file("word/document.xml")!.asText();
    expect(xml).toMatch(/No\. <\/w:t><\/w:r><w:r[^>]*><w:rPr>(?:(?!<\/w:rPr>).)*<w:u w:val="single"\/>(?:(?!<\/w:rPr>).)*<\/w:rPr><w:tab\/><\/w:r>/);
    expect(xml).not.toContain("BLANK_LINE");
  });

  it("lists children in the numbered rows and ticks the children box", () => {
    const t = docText(run("fl_divorce_201", pierce).document);
    expect(t).toEqual(expect.arrayContaining(["Avery Testperson", "Quinn Testperson", "Rowan Testperson"]));
    expect(t.some((x) => x.startsWith("[X]\tMy spouse and I have the following children"))).toBe(true);
  });

  // The two forms lay out the rows differently ("1. | name | age" vs "1. name | age").
  // A name put in the narrow number cell wraps one letter per line, so check the cell widths.
  it.each(["fl_divorce_201", "fl_all_family_140"])("%s: each child's name and age land in cells wide enough for them", (formId) => {
    const { document } = run(formId, kittitas);
    const rows = els(loadDocx(document).xml, "tr").map((tr) => kids(tr, "tc").map((tc) => ({
      text: norm(kids(tc, "p").map(paraText).join(" ")),
      width: Number(els(tc as never, "tcW")[0]?.getAttribute("w:w")),
    })));
    for (const c of kittitas.children) {
      const row = rows.find((r) => r.some((cell) => cell.text.endsWith(c.name)))!;
      const i = row.findIndex((cell) => cell.text.endsWith(c.name));
      expect(row[i].width, c.name).toBeGreaterThanOrEqual(2000);
      expect(row[i + 1].text, `${c.name} age`).toBe(String(c.age));
    }
  });

  it("ticks the finding boxes that point to the attachments it keeps", () => {
    const t = docText(run("fl_all_family_140", benton).document);
    expect(t).toContain("[X]\tA parent, or person living with a parent, has one or more of these problems. (Complete Attachments A and B.)");
    expect(t.some((x) => x.startsWith("[X]\tNo contact or limited schedule only. The children live with (name): Jordan Lee Testperson."))).toBe(true);
  });

  it("only offers email service when the matter says so", () => {
    const tickedEmail = (m: unknown) => docText(run("fl_divorce_200", m).document).find((x) => x.startsWith("[X]\tEmail (optional)"));
    expect(tickedEmail(pierce)).toBeUndefined();
    const withEmail = clone(pierce);
    withEmail.requests.acceptServiceByEmail = true;
    expect(tickedEmail(withEmail)).toContain(withEmail.representation.attorney.email);
  });
});

describe("Parenting Plan attachments follow the form's own instructions", () => {
  const base = loadMatter("petitioner-all-attachments-kittitas");
  const variant = (f: Partial<Record<"dv" | "other" | "sex" | "supervised", boolean>>, schedule: "residential" | "limited" = "residential") => {
    const m = clone(base);
    m.parentingPlan.findings = { abandonmentAbuseOrDomesticViolence: !!f.dv, otherProblems: !!f.other, sexOffenseOrAbuse: !!f.sex };
    m.parentingPlan.supervisedVisitation = !!f.supervised;
    m.parentingPlan.parentingTime = schedule === "residential" ? { schedule } : { schedule, childrenLiveWith: "petitioner" };
    return m;
  };

  const cases: [string, ReturnType<typeof variant>, string][] = [
    ["no findings", variant({}), "R"],
    ["3a only", variant({ dv: true }), "AR"],
    ["3b only", variant({ other: true }), "AR"],
    ["3c means A and B", variant({ sex: true }), "ABR"],
    ["supervised visitation", variant({ dv: true, supervised: true }), "ACR"],
    ["limited schedule, described in A", variant({ dv: true }, "limited"), "A"],
    ["everything", variant({ dv: true, other: true, sex: true, supervised: true }), "ABCR"],
    ["everything but limited", variant({ dv: true, other: true, sex: true, supervised: true }, "limited"), "ABC"],
  ];

  it.each(cases)("%s -> keeps %s", (_label, m, kept) => {
    const { document, receipt } = run("fl_all_family_140", m);
    expect(receipt.attachmentsKept.join("")).toBe(kept);
    expect(receipt.validation.every((v) => v.ok)).toBe(true);
    // every attachment footer still referenced is one that was kept: no orphan pages
    const footers = referencedFooters(loadDocx(document)).join("\n");
    for (const k of ["A", "B", "C", "R"]) expect(footers.includes(`Attachment ${k}:`), k).toBe(kept.includes(k));
  });

  it("derivation and preview agree", () => {
    const m = checkMatter(variant({ sex: true, supervised: true }));
    const p = preview(CATALOG.fl_all_family_140, m);
    expect(Object.fromEntries(p.attachments.map((a) => [a.key, a.included]))).toEqual(attachments(m));
    expect(p.assemblyOverride).toBeNull();
  });
});

describe("protection-order proceeding: the plan is filed whole, nothing removed", () => {
  const base = loadMatter("petitioner-all-attachments-kittitas");
  const poMatter = (findings: { dv: boolean; other: boolean; sex: boolean }) => {
    const m = clone(base);
    m.parentingPlan.findings = { abandonmentAbuseOrDomesticViolence: findings.dv, otherProblems: findings.other, sexOffenseOrAbuse: findings.sex };
    m.parentingPlan.supervisedVisitation = false;
    m.parentingPlan.parentingTime = { schedule: "residential" };
    m.parentingPlan.protectionOrderProceeding = true;
    m.requests.protectionOrder = true;
    return m;
  };

  it("keeps A, B, C and R even when no finding applies, and passes all three layers", () => {
    const { document, receipt } = run("fl_all_family_140", poMatter({ dv: false, other: false, sex: false }));
    expect(receipt.attachmentsKept.join("")).toBe("ABCR");
    expect(receipt.attachmentsRemoved).toEqual([]);
    expect(receipt.assemblyOverride).toBe("protection-order");
    expect(receipt.validation.every((v) => v.ok)).toBe(true);
    const footers = referencedFooters(loadDocx(document)).join("\n");
    for (const k of ["A", "B", "C", "R"]) expect(footers, k).toContain(`Attachment ${k}:`);
  });

  it("the section 3 boxes still state the findings, not the override", () => {
    const t = docText(run("fl_all_family_140", poMatter({ dv: false, other: false, sex: false })).document);
    expect(t.some((x) => x.startsWith("[X]\tNeither parent (or person living with a parent) has any of these problems. (Skip to 3.b.)"))).toBe(true);
    expect(t.some((x) => x.startsWith("[X]\tA parent"))).toBe(false);
  });

  it("the same findings without the override remove what does not apply", () => {
    const m = poMatter({ dv: true, other: false, sex: false });
    expect(run("fl_all_family_140", m).receipt.attachmentsKept.join("")).toBe("ABCR");
    m.parentingPlan.protectionOrderProceeding = false;
    expect(run("fl_all_family_140", m).receipt.attachmentsKept.join("")).toBe("AR");
  });

  it("preview and form-set resolution report the override", () => {
    const m = checkMatter(poMatter({ dv: false, other: false, sex: false }));
    const p = preview(CATALOG.fl_all_family_140, m);
    expect(p.assemblyOverride).toBe("protection-order");
    expect(p.attachments.every((a) => a.included)).toBe(true);
  });

  it("MATTER_INVALID: a protection-order proceeding with no protection order requested or in place", () => {
    const m = poMatter({ dv: false, other: false, sex: false });
    m.requests.protectionOrder = false;
    delete m.existingProtectionOrder;
    const r = refusal(() => run("fl_all_family_140", m));
    expect(r.code).toBe("MATTER_INVALID");
    expect(JSON.stringify(r.details)).toContain("parentingPlan.protectionOrderProceeding");
  });
});

describe("refusals: a precise error, never a half-filled court form", () => {
  const king = loadMatter("petitioner-no-children-king");
  const kittitas = loadMatter("petitioner-all-attachments-kittitas");

  it("MATTER_INCOMPLETE names the missing field", () => {
    const m = clone(king);
    delete m.county;
    const r = refusal(() => run("fl_divorce_201", m));
    expect(r.code).toBe("MATTER_INCOMPLETE");
    expect(JSON.stringify(r.details)).toContain("county");
  });

  it("MATTER_INVALID for a county that is not in Washington", () => {
    const m = clone(king);
    m.county = "Multnomah";
    expect(refusal(() => run("fl_divorce_201", m)).code).toBe("MATTER_INVALID");
  });

  it("MATTER_INVALID for supervised visitation with no finding to justify it", () => {
    const m = clone(kittitas);
    m.parentingPlan.findings = { abandonmentAbuseOrDomesticViolence: false, otherProblems: false, sexOffenseOrAbuse: false };
    m.parentingPlan.supervisedVisitation = true;
    expect(refusal(() => run("fl_all_family_140", m)).code).toBe("MATTER_INVALID");
  });

  it("MATTER_INVALID for a WSBA number sent as a number (054321 would lose its leading zero)", () => {
    const m = clone(king);
    m.representation.attorney.wsbaNumber = 54321;
    const r = refusal(() => run("fl_divorce_201", m));
    expect(r.code).toBe("MATTER_INVALID");
    expect(JSON.stringify(r.details)).toContain("representation.attorney.wsbaNumber");
  });

  it("MATTER_INVALID for separation before the marriage", () => {
    const m = clone(king);
    m.marriage.household = { status: "separate", since: "2001-01-01" };
    expect(refusal(() => run("fl_divorce_201", m)).code).toBe("MATTER_INVALID");
  });

  it("MATTER_INVALID for children without a Parenting Plan", () => {
    const m = clone(kittitas);
    delete m.parentingPlan;
    expect(refusal(() => run("fl_divorce_201", m)).code).toBe("MATTER_INVALID");
  });

  it("FORM_NOT_APPLICABLE: the respondent's lawyer does not serve a Summons", () => {
    expect(refusal(() => run("fl_divorce_200", loadMatter("respondent-limited-schedule-benton"))).code).toBe("FORM_NOT_APPLICABLE");
  });

  it("FORM_NOT_APPLICABLE: no Parenting Plan without children", () => {
    expect(refusal(() => run("fl_all_family_140", king)).code).toBe("FORM_NOT_APPLICABLE");
  });

  it("TABLE_OVERFLOW when there are more children than the form has rows", () => {
    const m = clone(kittitas);
    m.children.push({ name: "Seventh Testperson", age: 1 });
    const r = refusal(() => run("fl_divorce_201", m));
    expect(r.code).toBe("TABLE_OVERFLOW");
    expect(r.details).toMatchObject({ rows: 7, capacity: 6 });
  });
});

describe("evidence", () => {
  const pierce = loadMatter("petitioner-limitations-supervised-pierce");

  it("is deterministic: the same matter and form revision give the same bytes", () => {
    const a = run("fl_all_family_140", pierce), b = run("fl_all_family_140", pierce);
    expect(sha256(a.document)).toBe(sha256(b.document));
    expect(a.receipt.outputSha256).toBe(b.receipt.outputSha256);
    expect(a.receipt.receiptId).not.toBe(b.receipt.receiptId);
  });

  it("the receipt identifies the matter by id only, never by a party's name", () => {
    const { receipt } = run("fl_divorce_201", pierce);
    const json = JSON.stringify(receipt);
    expect(receipt.matterId).toBe("M-2026-00103");
    expect(json).not.toMatch(/Testperson|Jordan|Casey/);
    expect(receipt.sourceSha256).toBe(built("fl_divorce_201").record.sourceSha256);
  });
});
