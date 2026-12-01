/// <reference types="@testing-library/jest-dom" />
/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NewPersonForm } from "@/pages/clan/NewPerson";
import { findOrCreateFamily } from "@/lib/queries/families";
import { getKinshipIndex } from "@/lib/queries/kinship";
import { createPerson } from "@/lib/queries/persons";
import type { KinshipPerson } from "@/lib/kinship";

const mocks = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}));
vi.mock("@/components/Toast", () => ({
  useToast: () => ({
    success: mocks.toastSuccess,
    error: mocks.toastError,
  }),
}));
vi.mock("@/lib/queries/families", () => ({
  findOrCreateFamily: vi.fn(),
}));
vi.mock("@/lib/queries/kinship", () => ({
  getKinshipIndex: vi.fn(),
}));
vi.mock("@/lib/queries/persons", () => ({
  createPerson: vi.fn(),
  getPerson: vi.fn(),
}));
vi.mock("@/lib/queries/personAddresses", () => ({
  savePersonAddress: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/cache", () => ({
  invalidateClanData: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
}));
vi.mock("@/components/markdown/MarkdownEditor", () => ({
  default: () => null,
}));

const father: KinshipPerson = {
  id: "father-1",
  full_name: "Nguyễn Văn Bố",
  gender: "M",
  birth_year: 1970,
  father_id: null,
  mother_id: null,
};
const mother: KinshipPerson = {
  id: "mother-1",
  full_name: "Trần Thị Mẹ",
  gender: "F",
  birth_year: 1972,
  father_id: null,
  mother_id: null,
};

function renderForm() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <NewPersonForm
        clanId="clan-1"
        onDone={vi.fn()}
        onCancel={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

describe("NewPersonForm parent selection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getKinshipIndex).mockResolvedValue({
      ordered: [father, mother],
      byId: new Map([
        [father.id, father],
        [mother.id, mother],
      ]),
    });
    vi.mocked(findOrCreateFamily).mockResolvedValue({ id: "birth-family-1" });
    vi.mocked(createPerson).mockResolvedValue({ id: "new-person-1" });
  });

  it("creates the new person in the selected parents' birth family", async () => {
    renderForm();
    fireEvent.change(screen.getByTestId("person-name-input"), {
      target: { value: "Nguyễn Văn Con" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Chọn cha/mẹ đã có (không bắt buộc)",
      }),
    );

    const filters = await screen.findAllByPlaceholderText(
      "Gõ tên để lọc (không cần dấu)",
    );
    fireEvent.change(filters[0], { target: { value: "Nguyen Van Bo" } });
    fireEvent.click(await screen.findByText(father.full_name));
    fireEvent.change(filters[1], { target: { value: "Tran Thi Me" } });
    fireEvent.click(await screen.findByText(mother.full_name));

    fireEvent.click(screen.getByTestId("person-submit-button"));

    await waitFor(() => {
      expect(findOrCreateFamily).toHaveBeenCalledWith({
        clanId: "clan-1",
        partnerA: { id: father.id, gender: "M" },
        partnerB: { id: mother.id, gender: "F" },
      });
      expect(createPerson).toHaveBeenCalledWith(
        expect.objectContaining({
          clan_id: "clan-1",
          full_name: "Nguyễn Văn Con",
          birth_family_id: "birth-family-1",
        }),
      );
    });
  });

  it("leaves the person unattached when no parent is selected", async () => {
    renderForm();
    fireEvent.change(screen.getByTestId("person-name-input"), {
      target: { value: "Nguyễn Văn Mồ Côi" },
    });

    fireEvent.click(screen.getByTestId("person-submit-button"));

    await waitFor(() => {
      expect(createPerson).toHaveBeenCalledWith(
        expect.objectContaining({
          clan_id: "clan-1",
          full_name: "Nguyễn Văn Mồ Côi",
        }),
      );
    });
    expect(findOrCreateFamily).not.toHaveBeenCalled();
    expect(vi.mocked(createPerson).mock.calls[0][0]).not.toHaveProperty(
      "birth_family_id",
    );
  });

  it("supports linking a single parent", async () => {
    renderForm();
    fireEvent.change(screen.getByTestId("person-name-input"), {
      target: { value: "Nguyễn Văn Có Mẹ" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Chọn cha/mẹ đã có (không bắt buộc)",
      }),
    );

    const filters = await screen.findAllByPlaceholderText(
      "Gõ tên để lọc (không cần dấu)",
    );
    fireEvent.change(filters[1], { target: { value: "Tran Thi Me" } });
    fireEvent.click(await screen.findByText(mother.full_name));
    fireEvent.click(screen.getByTestId("person-submit-button"));

    await waitFor(() => {
      expect(findOrCreateFamily).toHaveBeenCalledWith({
        clanId: "clan-1",
        partnerA: { id: mother.id, gender: "F" },
        partnerB: null,
      });
      expect(createPerson).toHaveBeenCalledWith(
        expect.objectContaining({
          full_name: "Nguyễn Văn Có Mẹ",
          birth_family_id: "birth-family-1",
        }),
      );
    });
  });
});
