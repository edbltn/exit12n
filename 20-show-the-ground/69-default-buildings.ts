/** Preserve a saved choice; otherwise Exit 12N starts with buildings hidden and other areas keep their default. */
export function buildingsStartOn(areaKey: string, stored: string | null): boolean {
  if (stored === "0") return false;
  if (stored === "1") return true;
  return areaKey !== "";
}
