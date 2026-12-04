import type { ParsedGedcom } from "./parse";

export interface GedcomInspection {
  errors: string[];
  warnings: string[];
  personCount: number;
  familyCount: number;
  branchCount: number;
  relationshipCount: number;
}

/**
 * Validate the complete in-memory graph before asking the user to replace
 * the active clan directory. FAM records are authoritative for spouses and
 * children; INDI FAMC/FAMS pointers are checked for consistency.
 */
export function inspectGedcom(parsed: ParsedGedcom): GedcomInspection {
  const errors: string[] = [];
  const warnings: string[] = [];
  const people = new Map<string, ParsedGedcom["indis"][number]>();
  const families = new Map<string, ParsedGedcom["fams"][number]>();

  for (const person of parsed.indis) {
    if (people.has(person.ptr)) errors.push(`Mã cá nhân bị trùng: ${person.ptr}`);
    else people.set(person.ptr, person);
    if (!person.fullName.trim()) warnings.push(`Cá nhân ${person.ptr} chưa có họ tên.`);
  }

  for (const family of parsed.fams) {
    if (families.has(family.ptr)) errors.push(`Mã gia đình bị trùng: ${family.ptr}`);
    else families.set(family.ptr, family);
  }

  let relationshipCount = 0;
  const childFamily = new Map<string, string>();
  const spouseFamilies = new Map<string, Set<string>>();

  for (const family of parsed.fams) {
    for (const ptr of [family.husbandPtr, family.wifePtr, ...family.childPtrs]) {
      if (!ptr) continue;
      if (!people.has(ptr)) errors.push(`Gia đình ${family.ptr} tham chiếu người không tồn tại: ${ptr}`);
    }

    if (family.husbandPtr && family.wifePtr) relationshipCount++;
    const children = new Set<string>();
    for (const childPtr of family.childPtrs) {
      if (children.has(childPtr)) {
        errors.push(`Người ${childPtr} bị lặp trong gia đình ${family.ptr}.`);
        continue;
      }
      children.add(childPtr);
      const previous = childFamily.get(childPtr);
      if (previous && previous !== family.ptr) {
        errors.push(`Người ${childPtr} được gán làm con trong cả ${previous} và ${family.ptr}.`);
      } else {
        childFamily.set(childPtr, family.ptr);
      }
      relationshipCount++;
    }

    for (const spousePtr of [family.husbandPtr, family.wifePtr]) {
      if (!spousePtr) continue;
      const set = spouseFamilies.get(spousePtr) ?? new Set<string>();
      set.add(family.ptr);
      spouseFamilies.set(spousePtr, set);
    }
  }

  for (const person of parsed.indis) {
    if (person.famcPtr && !families.has(person.famcPtr)) {
      errors.push(`Không tìm thấy gia đình FAMC ${person.famcPtr} của ${person.fullName || person.ptr}.`);
    }
    for (const familyPtr of person.famsPtrs) {
      if (!families.has(familyPtr)) {
        errors.push(`Không tìm thấy gia đình FAMS ${familyPtr} của ${person.fullName || person.ptr}.`);
      }
    }
    const familyFromFAMC = person.famcPtr;
    const familyFromCHIL = childFamily.get(person.ptr);
    if (familyFromFAMC && familyFromCHIL && familyFromFAMC !== familyFromCHIL) {
      warnings.push(`Quan hệ FAMC/CHIL không thống nhất ở ${person.fullName || person.ptr}; ưu tiên liên kết CHIL trong FAM.`);
    }
    const famsFromIndi = new Set(person.famsPtrs);
    const famsFromFam = spouseFamilies.get(person.ptr) ?? new Set<string>();
    if ([...famsFromIndi].some((id) => !famsFromFam.has(id)) ||
        [...famsFromFam].some((id) => !famsFromIndi.has(id))) {
      warnings.push(`Quan hệ vợ/chồng FAMS/HUSB/WIFE chưa đồng nhất ở ${person.fullName || person.ptr}; ưu tiên HUSB/WIFE trong FAM.`);
    }
    if (person.inlaws.length) {
      warnings.push(`${person.fullName || person.ptr}: có ${person.inlaws.length} liên kết thông gia ngoài dòng họ; không tự tạo liên kết chéo khi nhập.`);
    }
  }

  const branchCount = new Set(
    parsed.indis.map((person) => person.branchName?.trim()).filter(Boolean),
  ).size;

  return {
    errors: [...new Set(errors)],
    warnings: [...new Set(warnings)],
    personCount: parsed.indis.length,
    familyCount: parsed.fams.length,
    branchCount,
    relationshipCount,
  };
}
