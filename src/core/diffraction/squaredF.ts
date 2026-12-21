/**
 * A measured |F| and its σ as F² and σ(F²).
 *
 *   F² = F·F,   σ(F²) = 2·max(|F|, σ(F))·σ(F)
 *
 * The first-order rule is σ(F²) = 2|F|σ(F). It goes to 0 with F, which would
 * give the weakest reflections the largest weights (and one with F = 0 no error
 * at all), so below |F| = σ(F) it is held at its value there, 2σ(F)². For a
 * Gaussian F the exact σ(F²) is √(4F²σ² + 2σ⁴): √2·σ² at F = 0.
 *
 * A negative F is squared like any other, as FullProf's manual has F
 * "transformed" to F². A reduction that writes −√|I| for an intensity below
 * background would mean −F² by it, which the file cannot say.
 */
export function squaredF(f: number, sigma: number): { readonly fSq: number; readonly sigma: number } {
  const s = Math.max(sigma, 0);
  return { fSq: f * f, sigma: 2 * Math.max(Math.abs(f), s) * s };
}
