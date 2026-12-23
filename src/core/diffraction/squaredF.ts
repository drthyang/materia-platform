/**
 * A measured F and its σ as F² and σ(F²).
 *
 *   F² = F·|F|,   σ(F²) = 2·max(|F|, σ(F))·σ(F)
 *
 * The first-order rule is σ(F²) = 2|F|σ(F). It goes to 0 with F, which would
 * give the weakest reflections the largest weights (and one with F = 0 no error
 * at all), so below |F| = σ(F) it is held at its value there, 2σ(F)². For a
 * Gaussian F the exact error of F² is √(4F²σ² + 2σ⁴): √2·σ² at F = 0. This rule is
 * MATERIA's; FullProf's manual says that F is transformed, not how. A
 * reduction may have formed σ(F) of a weak reflection by a rule of its own, which
 * the file does not name, so its σ(F²) may be off.
 *
 * A negative F is an intensity below background, which a reduction that lists F
 * writes as −√|I|: it is read as that intensity, −F² (the owner's decision,
 * 2026-12-22). A minus sign can also be the phase of a centrosymmetric
 * crystal's F. Those reflections are as strong as any, where a measured
 * intensity is not far below zero: a file with one below −5σ(F²), or with a
 * negative F that has no σ to tell by, is refused (`refusePhaseSign`). Where
 * every σ(F) is large that limit is never reached, so the share of negative F
 * counts too, phase signs being about half: above 40 % the file is refused,
 * above 30 % the page and MCP warn (the owner's decision D-37, 2026-12-22).
 */

/** The file lists F and σ(F), squared on reading, and how many of its F were negative. */
export interface SquaredFrom {
  readonly negative: number;
  /** Of how many F. Absent in a project saved before it was counted. */
  readonly of?: number;
  /** They were read as −F². Absent beside a count: a project saved before, which has them as +F². */
  readonly signed?: true;
}

/** A measured intensity is not further below zero than this many σ(F²). */
const NEGATIVE_LIMIT = 5;
/** More than this share of negative F, and the minus signs are taken for phase signs… */
const REFUSED_SHARE = 0.4;
/** …or are worth a look. */
const WARNED_SHARE = 0.3;
const INSTEAD = "Load the F² of your data reduction, or this list with every F positive.";
/** "31 of 100 F (31 %)". */
const shareText = (negative: number, of: number): string => `${negative} of ${of} F (${Number(((100 * negative) / of).toPrecision(3))} %)`;

export function squaredF(f: number, sigma: number): { readonly fSq: number; readonly sigma: number } {
  const s = Math.max(sigma, 0);
  return { fSq: f < 0 ? -(f * f) : f * f, sigma: 2 * Math.max(Math.abs(f), s) * s };
}

/** A whole list of F read as −F² where negative, or the reason it cannot be: too many of them. `where` names the file. */
export function squaredFromOf(where: string, negative: number, of: number): SquaredFrom {
  if (negative > REFUSED_SHARE * of) {
    throw new Error(`${where}: ${shareText(negative, of)} are negative. Of measured F few are, the weak ones below background; phase signs are about half. Above ${100 * REFUSED_SHARE} % the minus signs are taken for phase signs, and the file is not read. ${INSTEAD}`);
  }
  return { negative, of, ...(negative > 0 ? { signed: true as const } : {}) };
}

/** Stops the reading of a list of F at a minus sign that is not a weak intensity's. `where` names the file and the line. */
export function refusePhaseSign(where: string, { h, k, l }: { readonly h: number; readonly k: number; readonly l: number }, f: number, sigmaF: number): void {
  if (!(f < 0)) return;
  const { fSq, sigma } = squaredF(f, sigmaF);
  if (!(sigma > 0)) throw new Error(`${where}: ${h} ${k} ${l} has F = ${f} and no σ(F), so its minus sign cannot be told from a phase sign: only a weak intensity is below zero. ${INSTEAD}`);
  // A shade above the limit: F = −10σ(F) is on it, whatever the round-off.
  if (-fSq > NEGATIVE_LIMIT * sigma * (1 + 1e-9)) {
    const below = Number((-fSq / sigma).toPrecision(3));
    throw new Error(`${where}: ${h} ${k} ${l} has F = ${f} with σ(F) = ${sigmaF}, which as an intensity, −F², is ${below > NEGATIVE_LIMIT ? below : `more than ${NEGATIVE_LIMIT}`}σ(F²) below zero. A measured intensity is not below −${NEGATIVE_LIMIT}σ, so the minus signs of this file are phase signs, not weak intensities. ${INSTEAD}`);
  }
}

/** What the page, the report and the Agent say of data whose file lists F. */
export function squaredFromText({ negative, of, signed }: SquaredFrom): string {
  const said = "the file lists F, not F²: read as F² with σ(F²) = 2|F|σ(F), but at least 2σ(F)², MATERIA's own rule for a weak F: its σ(F²) is rebuilt from σ(F) and may be off";
  if (negative === 0) return said;
  return signed
    ? `${said}; ${negative} negative F read as ${negative === 1 ? "a negative intensity" : "negative intensities"}, −F²${of !== undefined && negative > WARNED_SHARE * of ? `. ${shareText(negative, of)} are negative: more than weak intensities usually are, and phase signs are about half. Check that the list holds measured F` : ""}`
    : `${said}; ${negative} negative F squared like the others, as MATERIA read them before: load the file again to have them as negative intensities, −F²`;
}
