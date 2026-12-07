import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: mocks.rpc },
}));

import { importGedcomIntoClan } from "@/lib/gedcom/import";
import { parseGedcom } from "@/lib/gedcom/parse";
import { inspectGedcom } from "@/lib/gedcom/validate";

const validGedcom = [
  "0 HEAD",
  "1 CHAR UTF-8",
  "0 @I1@ INDI",
  "1 NAME /Nguyen/ Van A",
  "1 SEX M",
  "1 FAMS @F1@",
  "0 @I2@ INDI",
  "1 NAME /Tran/ Thi B",
  "1 SEX F",
  "1 FAMS @F1@",
  "0 @I3@ INDI",
  "1 NAME /Nguyen/ Van C",
  "1 SEX M",
  "1 FAMC @F1@",
  "0 @F1@ FAM",
  "1 HUSB @I1@",
  "1 WIFE @I2@",
  "1 CHIL @I3@",
  "0 TRLR",
].join("\n");

describe("GEDCOM inspection", () => {
  it("counts people, families and relationships in a valid tree", () => {
    const report = inspectGedcom(parseGedcom(validGedcom));
    expect(report.errors).toEqual([]);
    expect(report.personCount).toBe(3);
    expect(report.familyCount).toBe(1);
    expect(report.relationshipCount).toBe(2);
  });

  it("rejects dangling family pointers before import", () => {
    const parsed = parseGedcom([
      "0 HEAD",
      "0 @I1@ INDI",
      "1 NAME /Test/ Person",
      "1 FAMC @F404@",
      "0 TRLR",
    ].join("\n"));
    expect(inspectGedcom(parsed).errors.join(" ")).toContain("FAMC @F404@");
  });

  it("reports inconsistent reciprocal FAMC/FAMS pointers as warnings", () => {
    const parsed = parseGedcom(validGedcom.replace("1 FAMS @F1@\n", ""));
    const report = inspectGedcom(parsed);
    expect(report.errors).toEqual([]);
    expect(report.warnings.some((warning) => warning.includes("FAMS/HUSB/WIFE"))).toBe(true);
  });
});

describe("importGedcomIntoClan", () => {
  beforeEach(() => {
    mocks.rpc.mockReset();
    mocks.rpc.mockResolvedValue({
      data: {
        imported_persons: 3,
        imported_families: 1,
        imported_branches: 0,
      },
      error: null,
    });
  });

  it("sends the complete graph in one atomic RPC and verifies returned counts", async () => {
    const parsed = parseGedcom(validGedcom);
    const result = await importGedcomIntoClan("clan-1", parsed);

    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    const [functionName, args] = mocks.rpc.mock.calls[0];
    expect(functionName).toBe("bulk_import_persons");
    expect(args.target_clan).toBe("clan-1");
    expect(args.payload.replace_existing).toBe(true);
    expect(args.payload.persons).toHaveLength(3);
    expect(args.payload.families).toHaveLength(1);
    expect(result).toMatchObject({
      personsCreated: 3,
      familiesCreated: 1,
      branchesCreated: 0,
    });
  });

  it("prefers FAM.CHIL over a conflicting INDI.FAMC pointer", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        imported_persons: 3,
        imported_families: 2,
        imported_branches: 0,
      },
      error: null,
    });
    const conflictingGedcom = validGedcom
      .replace("1 FAMC @F1@", "1 FAMC @F2@")
      .replace("0 TRLR", "0 @F2@ FAM\\n0 TRLR");
    const parsed = parseGedcom(conflictingGedcom);

    const result = await importGedcomIntoClan("clan-1", parsed);
    const [, args] = mocks.rpc.mock.calls[0];
    const child = args.payload.persons.find(
      (person: { full_name: string }) => person.full_name === "Nguyen Van C",
    );
    const familyFromChild = args.payload.families.find(
      (family: { husband_id: string | null; wife_id: string | null }) =>
        family.husband_id !== null && family.wife_id !== null,
    );

    expect(child.birth_family_id).toBe(familyFromChild.id);
    expect(result.familiesCreated).toBe(2);
    expect(result.warnings.some((warning) => warning.includes("FAMC/CHIL"))).toBe(true);
  });

  it("does not call the database when the GEDCOM graph is invalid", async () => {
    const parsed = parseGedcom([
      "0 HEAD",
      "0 @I1@ INDI",
      "1 NAME /Test/ Person",
      "1 FAMC @F404@",
      "0 TRLR",
    ].join("\n"));

    await expect(importGedcomIntoClan("clan-1", parsed)).rejects.toThrow("FAMC @F404@");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("surfaces RPC errors without reporting a partial success", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { message: "statement timeout" },
    });

    await expect(
      importGedcomIntoClan("clan-1", parseGedcom(validGedcom)),
    ).rejects.toThrow("statement timeout");
  });
});
