/**
 * What a site is — element, isotope, oxidation state — as each export names it.
 *
 * - **CIF**: the type symbol holds the element and the charge ("Fe3+"), and D
 *   for ²H. It cannot hold another isotope: in the core dictionary "digits
 *   designate an oxidation state and must be followed by a + or - character"
 *   (_atom_type_symbol), and it has no item for a mass number. So MATERIA's own
 *   loop, `_materia_site_species` ("7Li1+") beside the type symbol as written,
 *   says what the symbol leaves out, and parsers/cif.ts reads it back. The
 *   core item `_atom_type_scat_length_neutron` gives other programs the length.
 * - **X-ray data** (the owner's decision D-36): the CIF names neutral atoms,
 *   and H for ²H, with the rest in MATERIA's own loop. X-rays see the element
 *   alone, and MATERIA's form factors are of neutral atoms: "Fe3+" makes
 *   GSAS-II take the ion's, which the fit did not.
 * - **GSAS-II** (read in its package, gsas2main 5851, and GitHub's main of 2026-12-22: G2phase_CIF.py, GSASIIElem.py):
 *   reads the same symbols ("Fe3+" becomes its "Fe+3"); a symbol it does not
 *   know it takes for H. The isotope is a setting of the phase, one for each
 *   atom type: General['Isotope'][type] = '7', set by build_gpx.py. Its fit
 *   takes the length from its own table (GetBLtable reads atmdata.AtmBlens),
 *   whatever the project's General['Isotopes'] holds, so a length of MATERIA's
 *   cannot be given to it: the script says where the two differ. An absorber
 *   (¹⁵¹Eu, ¹⁵⁷Gd…) has 0 there and a resonance formula beside it (BlenResCW).
 * - **FullProf**: a neutron length given by the user (Nsc lines: name in four
 *   characters, b in 10⁻¹² cm, an imaginary part it does not use for neutrons,
 *   ITY = 0), whose name is the atom's type. A name of that kind without its
 *   line is read as the element it starts with, silently (rietx, PR 568, on
 *   FullProf 8.20), so a shortened name starts with no element's symbol.
 */

import type { AtomSite, StructureModel } from "@/core/crystal/types";
import type { Radiation } from "@/core/diffraction/types";
import { boundCoherentLength, tabulatedIsotopes } from "@/core/scattering/neutron";

type Species = Pick<AtomSite, "element" | "isotope" | "oxidationState">;

const isDeuterium = (s: Species): boolean => s.element === "D" || (s.element === "H" && s.isotope === 2);

/** "3+", "2-", "" for none. The 1 is written: GSAS-II misreads "Na+". */
function chargeText(s: Species): string {
  const q = s.oxidationState;
  return q === undefined || q === 0 || !Number.isInteger(q) ? "" : `${Math.abs(q)}${q > 0 ? "+" : "-"}`;
}

/** What a file's type symbols hold beside the element. */
export interface SymbolRule {
  readonly charge: boolean;
  /** D for ²H. */
  readonly deuterium: boolean;
}
/** The symbols of a CIF: all a symbol can say; of X-ray data, the neutral element alone. */
export const cifSymbols = (xray: boolean): SymbolRule => ({ charge: !xray, deuterium: !xray });

/** A site's CIF type symbol: "Fe3+", "D", or the neutral element. */
export function cifTypeSymbol(site: Species, rule: SymbolRule): string {
  return `${isDeuterium(site) ? (rule.deuterium ? "D" : "H") : site.element}${rule.charge ? chargeText(site) : ""}`;
}

const speciesText = (s: Species): string => `${s.isotope ?? ""}${s.element}${chargeText(s)}`;
/** The sites whose type symbol does not say all: an isotope (²H is H with one, D or not), a charge or a D the rule leaves out. */
const notSaid = (sites: readonly AtomSite[], rule: SymbolRule): AtomSite[] =>
  sites.filter((s) => s.isotope !== undefined || (!rule.charge && chargeText(s) !== "") || (!rule.deuterium && isDeuterium(s)));

/**
 * Said by every file MATERIA writes with neutral type symbols (a CIF of X-ray
 * data, a mode CIF), and by no other: there alone the charge of MATERIA's own
 * loop is believed beside a type symbol without one (the owner's decision D-90).
 */
export const NEUTRAL_SYMBOLS_TAG = "materia_species_symbols_neutral";

export const SPECIES_TAGS = ["materia_site_label", "materia_site_type_symbol", "materia_site_species"] as const;
/** The rows of MATERIA's own loop: the site, its type symbol as written here (changed since, the symbol wins), and what it is ("7Li1+"). */
export function speciesRows(sites: readonly AtomSite[], rule: SymbolRule): string[][] {
  return notSaid(sites, rule).map((s) => [s.label, cifTypeSymbol(s, rule), speciesText(s)]);
}

export const LENGTH_TAGS = ["atom_type_symbol", "atom_type_scat_length_neutron", "atom_type_scat_source"] as const;
/**
 * The core loop of neutron lengths (fm), one row for each type symbol of the
 * file, where the sites have an isotope the symbol cannot name: another program
 * can take ⁶²Ni's −8.7 there. "?" for a type of more than one species, or
 * without a tabulated length. The real part: the item is one number.
 */
export function lengthRows(sites: readonly AtomSite[], rule: SymbolRule): string[][] {
  if (!sites.some((s) => s.isotope !== undefined && !isDeuterium(s))) return [];
  const types = new Map<string, Set<string>>();
  const length = new Map<string, string>();
  for (const s of sites) {
    const type = cifTypeSymbol(s, rule);
    types.set(type, (types.get(type) ?? new Set()).add(isDeuterium(s) ? "D" : `${s.isotope ?? ""}${s.element}`));
    try { length.set(type, String(boundCoherentLength(s.element, s.isotope).re)); } catch { /* none tabulated: "?" */ }
  }
  return [...types].map(([type, species]) => {
    const b = species.size === 1 ? length.get(type) : undefined;
    return [type, b ?? "?", b === undefined ? "?" : "'Sears, Neutron News 3(3), 26 (1992)'"];
  });
}

const named = (sites: readonly AtomSite[], text: (s: AtomSite) => string = (s) => `${s.isotope ?? ""}${s.element}`): string => sites.map((s) => `${s.label} (${text(s)})`).join(", ");
/** The sites whose isotope a type symbol cannot name (D can). */
const isotopeSites = (structure: StructureModel): AtomSite[] => structure.sites.filter((s) => s.isotope !== undefined && !isDeuterium(s));
/** A charge that is not a whole number: no format of ours holds one. */
function brokenCharges(sites: readonly AtomSite[]): string[] {
  const odd = sites.filter((s) => s.oxidationState !== undefined && !Number.isInteger(s.oxidationState));
  return odd.length === 0 ? [] : [`An oxidation state that is not a whole number is not written: ${named(odd, (s) => `${s.element} ${s.oxidationState}`)}.`];
}

/** What the user has to know of a CIF: what its type symbols leave out, which another program does not read. Null when they say all. */
export const cifSpeciesNote = (fileName: string, structure: Pick<StructureModel, "sites">, rule: SymbolRule): string | null => cifNote(`“${fileName}” names`, structure, rule);

/** `cifSpeciesNote` of what `subject` says ("“a.cif” names", "The bundle's CIFs name"). */
function cifNote(subject: string, structure: Pick<StructureModel, "sites">, rule: SymbolRule): string | null {
  const out: string[] = [];
  const left = notSaid(structure.sites, rule).filter((s) => !(rule.deuterium && isDeuterium(s) && (rule.charge || chargeText(s) === "")));
  if (rule.charge && left.length > 0) {
    const more = left.length > 1;
    const given = new Set(lengthRows(structure.sites, rule).filter((r) => r[1] !== "?").map((r) => r[0]));
    const [some, none] = [true, false].map((has) => left.filter((s) => given.has(cifTypeSymbol(s, rule)) === has).map((s) => s.label).join(", "));
    const unless = `unless it takes the length in _${LENGTH_TAGS[1]}`;
    const length = !some ? "" : !none ? `, ${unless}` : ` for ${none}; for ${some} too, ${unless}`;
    out.push(`${subject} ${more ? "isotopes" : "an isotope"}: ${named(left)}. CIF has no item for ${more ? "them, so they are" : "it, so it is"} in MATERIA's own (_materia_site_species): another program reads the natural element${length}.`);
  } else if (left.length > 0) {
    out.push(`${subject} the neutral element alone for ${named(left, speciesText)}. The rest is in MATERIA's own item (_materia_site_species), which another program does not read.`);
  }
  out.push(...brokenCharges(structure.sites));
  return out.length > 0 ? out.join(" ") : null;
}

/** What the files of a PDFgui bundle cannot hold, for its README and the page: PDFgui's and PDFfit2's name the element alone; the CIFs as every CIF. The mCIF beside them has every charge, and is not spoken of. */
export function pdfBundleSpeciesNotes(phases: readonly StructureModel[], xray: boolean): string[] {
  const sites = phases.flatMap((p) => p.sites);
  const cif = cifNote("The bundle's CIFs name", { sites: sites.map(({ oxidationState, ...s }) => (oxidationState !== undefined && Number.isInteger(oxidationState) ? { ...s, oxidationState } : s)) }, cifSymbols(xray));
  const isotopes = sites.filter((s) => s.isotope !== undefined || s.element === "D");
  const charged = sites.filter((s) => chargeText(s) !== "");
  return [
    ...(isotopes.length > 0 && !xray ? [`The .stru and PDFgui's project name the element alone: ${named(isotopes)}. The PDFfit2 script sets the isotopes' scattering lengths; PDFgui takes the natural element's from its own table.`] : []),
    ...(isotopes.length > 0 && xray ? [`The .stru names the element alone: ${named(isotopes)}. X-rays do not see the isotope.`] : []),
    ...(charged.length > 0 ? [`The .stru names neutral atoms: the charges of ${named(charged, speciesText)} are left out.`] : []),
    ...(cif ? [cif] : []),
    ...brokenCharges(sites),
  ];
}

/** The isotopes of GSAS-II's own table (atmdata.AtmBlens, gsas2main 5851), H and D apart. */
const GSAS2_ISOTOPES: Readonly<Record<string, readonly number[]>> = {
  Ac: [227], Al: [27], Am: [243], Ar: [36, 40], As: [75], At: [210], Au: [197], B: [10, 11], Bi: [209], Bk: [247], Br: [79, 81], C: [12, 13], Ca: [40,
  44], Cd: [112, 113, 114, 116], Cf: [249], Cl: [35, 37], Cm: [244], Co: [59], Cr: [50, 52, 53, 54], Cs: [133], Cu: [63, 65], Er: [167], Eu: [151, 153],
  F: [19], Fe: [54, 56, 57, 58], Fr: [223], Gd: [155, 157, 160], He: [3, 4], Ho: [165], I: [127], In: [113, 115, 115], Ir: [193], K: [39, 41], Li: [6,
  7], Lu: [176], Mg: [24, 25, 26], Mn: [55], N: [14, 15], Na: [23], Nb: [93], Ne: [20, 21, 22], Ni: [58, 60, 61, 62, 64], Np: [237], O: [16, 17, 18], P:
  [31], Pa: [231], Pm: [147], Po: [209], Pr: [141], Pu: [239, 240, 242], Ra: [226], Rh: [103], Rn: [222], S: [32, 33, 34], Sc: [45], Si: [28, 29, 30],
  Sm: [149, 152, 154], Ta: [181], Tb: [159], Tc: [99], Th: [232], Ti: [46, 47, 48, 49, 50], Tm: [169], U: [235, 238], V: [51], Yb: [168], Zn: [64, 66,
  67, 68],
};

/** Stops a bundle of neutron data whose site names an isotope without a tabulated length: the fit has none for it either. */
export function refuseUnknownLength(program: string, phases: readonly StructureModel[], radiation: Radiation): void {
  if (radiation.kind === "xray") return;
  const unknown = phases.flatMap((p) => p.sites).filter((s) => s.isotope !== undefined && !isDeuterium(s) && !tabulatedIsotopes(s.element).includes(s.isotope));
  if (unknown.length === 0) return;
  throw new Error(`${program} bundle: ${named(unknown)} ${unknown.length > 1 ? "have" : "has"} no neutron scattering length in MATERIA's table (Sears 1992); the bundle is not written. Take the mass number off for the natural element.`);
}

/** The isotopes build_gpx.py sets in a phase: site label, mass number and the fit's length (fm, real part). None for X-ray data. */
export function gsas2Isotopes(structure: StructureModel, radiation: Radiation): [string, string, number][] {
  return radiation.kind === "xray" ? [] : isotopeSites(structure).map((s) => [s.label, String(s.isotope), boundCoherentLength(s.element, s.isotope).re]);
}

/** The phase's atom types that hold more than one isotope: GSAS-II cannot. */
function mixedTypes(structure: StructureModel): AtomSite[][] {
  const byType = new Map<string, AtomSite[]>();
  for (const s of structure.sites) byType.set(cifTypeSymbol(s, cifSymbols(false)), [...(byType.get(cifTypeSymbol(s, cifSymbols(false))) ?? []), s]);
  return [...byType.values()].filter((sites) => !isDeuterium(sites[0]!) && new Set(sites.map((s) => s.isotope)).size > 1);
}

export interface PcrSpecies {
  /** An atom's Typ. */
  readonly typeOf: (site: AtomSite) => string;
  /** The user-given neutron lengths (Nsc of them): the name and b, real part, in fm as the fit used it. */
  readonly lengths: readonly { readonly name: string; readonly b: number }[];
}

/** The atom types of a `.pcr` and the lengths it has to give. X-ray data and natural elements: the element, and none. */
export function pcrSpecies(phases: readonly StructureModel[], neutron: boolean): PcrSpecies {
  const names = new Map<string, { name: string; b: number }>();
  const keyOf = (s: Species): string | null => (!neutron ? null : isDeuterium(s) ? "D" : s.isotope !== undefined ? `${s.isotope}${s.element}` : null);
  const taken = new Set<string>();
  for (const site of phases.flatMap((p) => p.sites)) {
    const key = keyOf(site);
    if (key === null || names.has(key)) continue;
    // "LI7", "D". A name has four characters, so ¹⁶⁰Gd is "Q160": cut to "G160" or "C113" it could be read as another element's.
    const full = key === "D" ? "D" : `${site.element.toUpperCase()}${site.isotope}`;
    const name = [full, ...[..."QXZJ", ..."AELMRT"].map((c) => `${c}${site.isotope}`)].find((n) => n.length <= 4 && !taken.has(n))!;
    taken.add(name);
    names.set(key, { name, b: boundCoherentLength(site.element, site.isotope).re });
  }
  return { typeOf: (s) => names.get(keyOf(s) ?? "")?.name ?? s.element, lengths: [...names.values()] };
}

/** What the program of a bundle cannot hold of the sites' isotopes and charges, for the README, the page and MCP. */
export function bundleSpeciesNotes(target: "fullprof" | "gsas2", phases: readonly StructureModel[], radiation: Radiation): string[] {
  const xray = radiation.kind === "xray";
  const sites = phases.flatMap((p) => p.sites);
  const broken = brokenCharges(sites);
  if (target === "gsas2") {
    const left = xray ? notSaid(sites, cifSymbols(true)) : [];
    if (xray) return [...(left.length > 0 ? [`The CIFs of X-ray data name the neutral element alone, as the fit has it, for ${named(left, speciesText)}. The rest is in MATERIA's own item (_materia_site_species), which GSAS-II does not read.`] : []), ...broken];
    const unknown = phases.flatMap(isotopeSites).filter((s) => !GSAS2_ISOTOPES[s.element]?.includes(s.isotope!));
    return [
      ...phases.flatMap((p) => mixedTypes(p).map((of) => `GSAS-II holds one isotope for each atom type of a phase, and ${p.name || p.id} has more of ${cifTypeSymbol(of[0]!, cifSymbols(false))}: ${named(of)}. They are written as the natural element.`)),
      ...(unknown.length > 0 ? [`GSAS-II has no scattering length for ${named(unknown)}: written as the natural element.`] : []),
      ...broken,
    ];
  }
  const absorbing = xray ? [] : sites.filter((s) => s.isotope !== undefined && boundCoherentLength(s.element, s.isotope).im !== 0);
  const left = xray ? notSaid(sites, cifSymbols(true)) : sites.filter((s) => chargeText(s) !== "");
  return [
    ...(absorbing.length > 0 ? [`FullProf takes the real part of a neutron scattering length alone: the imaginary part of ${absorbing.map((s) => `${s.label} (${s.isotope}${s.element}), ${Math.abs(boundCoherentLength(s.element, s.isotope).im)} fm`).join("; ")}, is left out.`] : []),
    ...(left.length > 0 ? [`The .pcr names ${xray ? "the neutral element" : "neutral atoms, and leaves out the charges"} of ${named(left, speciesText)}. A magnetic phase needs the ion, to choose its form factor.`] : []),
    ...broken,
  ];
}

/** The README's lines on isotopes and charges; none when the sites have neither. */
export function speciesReadme(target: "fullprof" | "gsas2", phases: readonly StructureModel[], radiation: Radiation): string[] {
  const isotopes = phases.flatMap((p) => p.sites).filter((s) => s.isotope !== undefined || s.element === "D");
  const out: string[] = [];
  if (isotopes.length > 0 && radiation.kind !== "xray") {
    const b = (s: AtomSite): string => `${boundCoherentLength(s.element, s.isotope).re} fm`;
    if (target === "gsas2") {
      out.push(
        `Isotopes, with the scattering lengths of the fit (Sears 1992): ${isotopes.map((s) => `${s.label} (${s.isotope ?? ""}${s.element}) ${b(s)}`).join(", ")}.`,
        `GSAS-II names deuterium by the atom type D; build_gpx.py sets the others in the phase (General, Isotope).`,
        `Without the script they are the natural element. GSAS-II's fit takes every length from its own table, whatever`,
        `the project says, so the script cannot give it the fit's: it prints the two where they differ by more than 1 %`,
        `(6Li 2.27 for 2.0 fm). It computes a strong absorber's (113Cd, 149Sm, 151Eu, 155Gd, 157Gd, 167Er, 168Yb, 176Lu,`,
        `239Pu, 240Pu) from the wavelength.`,
      );
    } else {
      const { typeOf } = pcrSpecies(phases, true);
      out.push(
        `Isotopes: ${isotopes.map((s) => `${s.label} (${s.isotope ?? ""}${s.element}) is ${typeOf(s)}, ${b(s)}`).join("; ")}.`,
        `The scattering lengths (Sears 1992, as the fit used them) are in the .pcr as additional scattering factors,`,
        `in units of 1e-12 cm; the atoms name them in Typ.`,
      );
    }
  }
  out.push(...bundleSpeciesNotes(target, phases, radiation));
  return out.length > 0 ? ["", ...out] : [];
}
