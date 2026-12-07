import { supabase } from "@/lib/supabase";

import type { ParsedGedcom, ParsedIndi } from "./parse";
import { inspectGedcom } from "./validate";

export interface GedcomImportResult {
  personsCreated: number;
  familiesCreated: number;
  branchesCreated: number;
  warnings: string[];
}

/**
 * Import a complete GEDCOM tree in one database transaction.
 * The RPC allocates/uses the IDs supplied here, inserts the complete family
 * graph, and recomputes generations once. Replacement is performed inside
 * that same transaction, so a failed import cannot leave the old tree hidden.
 */
export async function importGedcomIntoClan(
  clanId: string,
  parsed: ParsedGedcom,
): Promise<GedcomImportResult> {
  const inspection = inspectGedcom(parsed);
  if (!inspection.personCount) {
    throw new Error("Tệp GEDCOM không có bản ghi cá nhân (INDI) hợp lệ.");
  }
  if (inspection.errors.length) {
    throw new Error(
      "GEDCOM không hợp lệ: " + inspection.errors.slice(0, 5).join(" | "),
    );
  }

  const ptrToId = new Map<string, string>();
  for (const indi of parsed.indis) {
    if (ptrToId.has(indi.ptr)) {
      throw new Error(`GEDCOM có mã cá nhân bị trùng: ${indi.ptr}`);
    }
    ptrToId.set(indi.ptr, crypto.randomUUID());
  }

  const famPtrToId = new Map<string, string>();
  for (const fam of parsed.fams) {
    if (famPtrToId.has(fam.ptr)) {
      throw new Error(`GEDCOM có mã gia đình bị trùng: ${fam.ptr}`);
    }
    famPtrToId.set(fam.ptr, crypto.randomUUID());
  }

  // Validate every pointer before sending anything to the database.
  for (const indi of parsed.indis) {
    if (indi.famcPtr && !famPtrToId.has(indi.famcPtr)) {
      throw new Error(`Không tìm thấy gia đình ${indi.famcPtr} của ${indi.fullName}.`);
    }
    for (const famPtr of indi.famsPtrs) {
      if (!famPtrToId.has(famPtr)) {
        throw new Error(`Không tìm thấy gia đình ${famPtr} của ${indi.fullName}.`);
      }
    }
  }

  const childToFamily = new Map<string, string>();
  const families = parsed.fams.map((fam) => {
    for (const personPtr of [fam.husbandPtr, fam.wifePtr, ...fam.childPtrs]) {
      if (personPtr && !ptrToId.has(personPtr)) {
        throw new Error(`Gia đình ${fam.ptr} tham chiếu cá nhân không tồn tại: ${personPtr}`);
      }
    }
    const familyId = famPtrToId.get(fam.ptr)!;
    for (const childPtr of fam.childPtrs) {
      if (childToFamily.has(childPtr)) {
        throw new Error(`Cá nhân ${childPtr} được gán vào nhiều gia đình sinh.`);
      }
      childToFamily.set(childPtr, familyId);
    }
    return {
      id: familyId,
      husband_id: fam.husbandPtr ? ptrToId.get(fam.husbandPtr) ?? null : null,
      wife_id: fam.wifePtr ? ptrToId.get(fam.wifePtr) ?? null : null,
      union_type: "marriage",
    };
  });

  // This import replaces the active directory, so create fresh branch rows.
  const branchNames = [
    ...new Set(
      parsed.indis
        .map((indi) => indi.branchName?.trim())
        .filter((name): name is string => Boolean(name)),
    ),
  ];
  const branchByName = new Map<string, string>();
  const branches = branchNames.map((name) => {
    const id = crypto.randomUUID();
    branchByName.set(name, id);
    return { id, name };
  });

  const persons = parsed.indis.map((indi) => ({
    id: ptrToId.get(indi.ptr)!,
    ...indiToPayload(indi),
    branch_id: indi.branchName
      ? branchByName.get(indi.branchName.trim()) ?? null
      : null,
    // FAM.CHIL is authoritative when an INDI.FAMC pointer disagrees.
    // inspectGedcom reports the mismatch and the import must follow the
    // same precedence to avoid attaching a child to the wrong birth family.
    birth_family_id:
      childToFamily.get(indi.ptr) ??
      (indi.famcPtr ? famPtrToId.get(indi.famcPtr) : null) ??
      null,
  }));

  const { data, error } = await supabase.rpc("bulk_import_persons", {
    target_clan: clanId,
    payload: {
      branches,
      families,
      persons,
      replace_existing: true,
    },
    p_finalize: true,
  });

  if (error) {
    throw new Error(`Nhập GEDCOM thất bại: ${error.message}`);
  }

  const result = data as {
    imported_persons?: number;
    imported_families?: number;
    imported_branches?: number;
  } | null;
  const personsCreated = Number(result?.imported_persons ?? 0);
  const familiesCreated = Number(result?.imported_families ?? 0);
  const branchesCreated = Number(result?.imported_branches ?? 0);

  if (
    personsCreated !== parsed.indis.length ||
    familiesCreated !== parsed.fams.length
  ) {
    throw new Error(
      `Số lượng nhập không khớp: tệp có ${parsed.indis.length} người/${parsed.fams.length} gia đình, ` +
      `cơ sở dữ liệu báo ${personsCreated} người/${familiesCreated} gia đình.`,
    );
  }

  return { personsCreated, familiesCreated, branchesCreated, warnings: inspection.warnings };
}

function indiToPayload(indi: ParsedIndi) {
  return {
    full_name: indi.fullName || "—",
    gender: indi.gender,
    is_living: indi.isLiving,
    is_root: indi.isRoot,
    birth_date: indi.birthDate,
    birth_date_precision: indi.birthDatePrecision,
    death_date: indi.deathDate,
    death_date_precision: indi.deathDatePrecision,
    birth_place: indi.birthPlace,
    burial_place: indi.burialPlace,
    courtesy_name: indi.courtesyName,
    nickname: indi.nickname,
    posthumous_name: indi.posthumousName,
    bio: indi.bio,
    birth_lunar_year: indi.birthLunarYear,
    birth_lunar_month: indi.birthLunarMonth,
    birth_lunar_day: indi.birthLunarDay,
    death_lunar_year: indi.deathLunarYear,
    death_lunar_month: indi.deathLunarMonth,
    death_lunar_day: indi.deathLunarDay,
    death_anniv_lunar_month: indi.gioMonth,
    death_anniv_lunar_day: indi.gioDay,
  };
}
