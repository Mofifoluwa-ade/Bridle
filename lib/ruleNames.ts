/** Nicknames for rules, such as "Rent agent". Kept in this browser only; the contract has no name field. */
const key = (id: number | string) => `bridle:rule-name:${id}`;

export function getRuleName(id: number | string): string {
  try {
    return localStorage.getItem(key(id)) ?? "";
  } catch {
    return "";
  }
}

export function setRuleName(id: number | string, name: string): string {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 40);
  try {
    if (clean) localStorage.setItem(key(id), clean);
    else localStorage.removeItem(key(id));
  } catch {}
  return clean;
}
