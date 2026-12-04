import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { from: mocks.from },
}));

import {
  importGedcomIntoClan,
  replaceClanDirectory,
} from "@/lib/gedcom/import";
import { parseGedcom } from "@/lib/gedcom/parse";

describe("replaceClanDirectory", () => {
  beforeEach(() => {
    mocks.from.mockReset();
    mocks.from.mockImplementation(() => {
      const result = Promise.resolve({ error: null });
      const query = {
        update: vi.fn(() => query),
        eq: vi.fn(() => query),
        is: vi.fn(() => result),
      };
      return query;
    });
  });

  describe("importGedcomIntoClan", () => {
    it("continues after an individual insert rejects and reports the failure", async () => {
      let personInsertCount = 0;
      mocks.from.mockImplementation((table: string) => {
        const query = {
          insert: vi.fn(() => query),
          select: vi.fn(() => query),
          single: vi.fn(async () => {
            if (table !== "persons") {
              return { data: { id: `${table}-1` }, error: null };
            }
            const index = personInsertCount++;
            if (index === 0) throw new Error("network interrupted");
            return { data: { id: `person-${index}` }, error: null };
          }),
          update: vi.fn(() => query),
          eq: vi.fn(() => query),
          is: vi.fn(() => query),
        };
        return query;
      });

      const parsed = parseGedcom(
        [
          "0 HEAD",
          "1 SOUR test",
          "0 @I1@ INDI",
          "1 NAME First /Person/",
          "0 @I2@ INDI",
          "1 NAME Second /Person/",
          "0 TRLR",
        ].join("\n"),
      );
      const result = await importGedcomIntoClan("clan-1", parsed);

      expect(result.personsCreated).toBe(1);
      expect(result.warnings).toEqual([
        "person First Person: network interrupted",
      ]);
    });
  });

  it("soft-deletes the existing families, people, and branches", async () => {
    await replaceClanDirectory("clan-1");

    expect(mocks.from.mock.calls.map(([table]) => table)).toEqual([
      "families",
      "persons",
      "branches",
    ]);
    for (const call of mocks.from.mock.results) {
      expect(call.value.update).toHaveBeenCalledWith({
        deleted_at: expect.any(String),
      });
      expect(call.value.eq).toHaveBeenCalledWith("clan_id", "clan-1");
      expect(call.value.is).toHaveBeenCalledWith("deleted_at", null);
    }
  });

  it("stops and reports an error if clearing a table fails", async () => {
    mocks.from.mockImplementation((table: string) => {
      const result = Promise.resolve({
        error: table === "persons" ? { message: "permission denied" } : null,
      });
      const query = {
        update: vi.fn(() => query),
        eq: vi.fn(() => query),
        is: vi.fn(() => result),
      };
      return query;
    });

    await expect(replaceClanDirectory("clan-1")).rejects.toThrow(
      "Could not replace existing persons: permission denied",
    );
    expect(mocks.from.mock.calls.map(([table]) => table)).toEqual([
      "families",
      "persons",
    ]);
  });
});
