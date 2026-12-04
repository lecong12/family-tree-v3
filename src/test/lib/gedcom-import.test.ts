import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { from: mocks.from },
}));

import { replaceClanDirectory } from "@/lib/gedcom/import";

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
