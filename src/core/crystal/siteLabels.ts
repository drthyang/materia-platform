/** Letter suffixes a, b, …, z, aa, ab, … */
function suffix(n: number): string {
  const prefix = n < 26 ? "" : suffix(Math.floor(n / 26) - 1);
  return prefix + String.fromCharCode(97 + n % 26);
}

/** Split orbits advance by their class count. Repeated file labels ending in a letter take numbers (N2, S3). */
export function freeLabel(base: string, taken: Set<string>, index: number, splitCount?: number): string {
  if (splitCount === 1) return base;
  const numbered = splitCount === undefined && /[a-z]$/i.test(base);
  for (let i = index; ; i += splitCount ?? 1) {
    const label = base + (numbered ? i + 1 : suffix(i));
    if (taken.has(label)) continue;
    taken.add(label);
    return label;
  }
}

export const LISTED = 6;

/** Reserve original names and other references before assigning names in file order. */
export function uniqueLabels(names: string[], reserve?: (taken: Set<string>) => void) {
  const taken = new Set(names);
  if (taken.size === names.length) return;
  const count = names.length - taken.size;
  const first = new Set(taken);
  reserve?.(taken);
  const repeated = new Map<string, string[]>();
  const notes: string[] = [];
  const labels = names.map(name => {
    if (first.delete(name)) return name;
    const group = repeated.get(name) ?? [name];
    const label = freeLabel(name, taken, group.length);
    group.push(label);
    repeated.set(name, group);
    if (notes.length < LISTED) notes.push(`Another atom named ${name} is now ${label}`);
    return label;
  });
  const more = count > LISTED ? `, and ${count - LISTED} more` : "";
  return { labels, repeated, labelNote: notes.join(". ") + more + "." };
}
