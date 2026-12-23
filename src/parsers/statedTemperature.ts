/**
 * The sample temperature a data file states, when it states one, by the
 * coordinator's rule (review round 2 of #194): only where a line says it is
 * the sample's or the measurement's. The line, its comment mark ("#", "!")
 * aside, begins "temperature", "sample temperature", "measurement
 * temperature" or "measured at" (then optionally "T ="), optionally followed
 * by ":", "=", "is" or "was", then one value in kelvin (an uncertainty after
 * it, "± 0.05" or "(1)", allowed), and nothing after it but punctuation; or
 * it begins "T =" or "temp=", likewise. A CIF's _diffrn_ambient_temperature
 * (K) counts too.
 *
 * Anything else reads none: a word before "temperature" ("Target", "Debye",
 * "Curie", "Base", "Maximum", "annealed at"), a second temperature, a range
 * or a rate after the value, a value in °C, a number with no unit. A missed
 * reading is safe; a wrong one is not. A value at or below 0 K (a
 * reduction's placeholder) does not count. Two different temperatures in one
 * file give none.
 */

export interface StatedTemperature {
  /** Kelvin. */
  readonly kelvin: number;
  /** The text it was read from, trimmed. */
  readonly text: string;
}

export type TemperatureReading =
  | { readonly kind: "stated"; readonly temperature: StatedTemperature }
  | { readonly kind: "none" }
  | { readonly kind: "conflicting"; readonly values: readonly StatedTemperature[] };

const NUM = String.raw`([-+]?\d+(?:\.\d+)?)`;
/** An uncertainty after the value ("10 ± 0.05 K", "10(1) K"): the value is read, the uncertainty left. */
const UNCERTAINTY = String.raw`(?:\s*(?:±|\+/-)\s*\d+(?:\.\d+)?|\(\d+\))?`;
/** The value in kelvin, and nothing after it but punctuation. */
const VALUE_TO_END = String.raw`${NUM}${UNCERTAINTY}\s*K(?![A-Za-z0-9/])[\s.,;:)!]*$`;
const LEAD = String.raw`^[\s#!;*%]*`;
const LINE_PATTERNS: readonly RegExp[] = [
  // "Temperature: 10 K", "Sample temperature was 100 K", "measurement temperature = 4.2 K", "Temp: 4.2 K"
  new RegExp(String.raw`${LEAD}(?:(?:sample|measurement)\s+)?temp(?:erature)?\b\s*(?::|=|\bis\b|\bwas\b)?\s*${VALUE_TO_END}`, "i"),
  // "measured at 300 K", "measured at T = 300 K"
  new RegExp(String.raw`${LEAD}measured\s+at\s*(?:T\s*=\s*)?(?::|=|\bis\b|\bwas\b)?\s*${VALUE_TO_END}`, "i"),
  // "T = 300 K", "temp=4.2K" at the start of a line
  new RegExp(String.raw`${LEAD}(?:T|temp)\s*=\s*${VALUE_TO_END}`, "i"),
];
/** A CIF's measurement temperature, always kelvin: a CIF number, an exponent allowed ("1e2" is 100), its uncertainty "(2)" after it. */
const CIF = /^\s*_diffrn_ambient_temperature\s+([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)(?:\(\d+\))?\s*$/;

export function statedTemperature(text: string | null | undefined): TemperatureReading {
  if (!text) return { kind: "none" };
  const found: StatedTemperature[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = LINE_PATTERNS.map((re) => raw.match(re)).find((x) => x) ?? raw.match(CIF);
    if (!m) continue;
    const kelvin = Number(m[1]);
    if (!Number.isFinite(kelvin) || kelvin <= 0) continue;
    found.push({ kelvin, text: raw.trim().slice(0, 160) });
  }
  if (found.length === 0) return { kind: "none" };
  // Two values that differ are two temperatures (10 K and 10.4 K conflict): the file states none for certain.
  const distinct = found.filter((t, i) => found.findIndex((u) => u.kelvin === t.kelvin) === i);
  return distinct.length === 1 ? { kind: "stated", temperature: found[0]! } : { kind: "conflicting", values: distinct };
}
