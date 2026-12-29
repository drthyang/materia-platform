/**
 * The last check on a number before it is written into a file another program
 * reads. Each writer calls it where it formats a number (the `.pcr`'s fields,
 * the `.instprm`'s values, the script's literals), so what is checked is the
 * number itself: not the file's text, in which a phase called "NaN" or a
 * project called "Infinity" is a name, and not by the file's name.
 */

/** `x` when it is a finite number; otherwise the export stops, naming what the value is. */
export function finiteOrStop(x: number, what: string): number {
  if (!Number.isFinite(x)) throw new Error(`${what} is ${x}, which is not a finite number; the file is not written.`);
  return x;
}

/** Use the shortest round-trip decimal when fixed places would erase a nonzero value. */
export function fixedOrExact(x: number, decimals: number): string {
  const fixed = x.toFixed(decimals);
  return x !== 0 && Number(fixed) === 0 ? String(x) : fixed;
}
