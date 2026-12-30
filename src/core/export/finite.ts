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

/** Keep fixed places unless they give fewer than four significant digits. */
export function fixedOrFourSignificant(x: number, decimals: number): string {
  return x !== 0 && Math.abs(x) < 10 ** (3 - decimals) ? String(Number(x.toPrecision(4))) : x.toFixed(decimals);
}
