/**
 * What a site is — element, isotope, oxidation state — as each export names it.
 *
 * - **CIF**: the type symbol holds the element and the charge ("Fe3+"), and D
 *   for ²H. It cannot hold another isotope: in the core dictionary "digits
 *   designate an oxidation state and must be followed by a + or - character"
 *   (_atom_type_symbol), and it has no item for a mass number. So MATERIA's own
 *   item, `_materia_site_species` ("7Li1+"), says what the symbol leaves out,
 *   and parsers/cif.ts reads it back.
 * - **GSAS-II** (read in its package, gsas2main 5851: G2phase_CIF.py, GSASIIElem.py): reads the same symbols
 *   ("Fe3+" becomes its "Fe+3"); a symbol it does not know it takes for H. The
 *   isotope is a setting of the phase, one for each atom type:
 *   General['Isotope'][type] = '7', set by build_gpx.py.
 * - **FullProf**: a neutron length given by the user (Nsc lines: name in four
 *   characters, b in 10⁻¹² cm, an imaginary part it does not use for neutrons,
 *   ITY = 0), whose name is the atom's type.
 *
 * X-rays see the element alone, and MATERIA's form factors are of neutral
 * atoms. The bundles of X-ray data therefore name neutral elements: GSAS-II
 * would take an ion's form factor for "Fe3+", which the fit did not.
 */

import type { AtomSite, StructureModel } from "@/core/crystal/types";
import type { Radiation } from "@/core/diffraction/types";
import { boundCoherentLength } from "@/core/scattering/neutron";

type Species = Pick<AtomSite, "element" | "isotope" | "oxidationState">;

const isDeuterium = (s: Species): boolean => s.element === "D" || (s.element === "H" && s.isotope === 2);

/** "3+", "2-", "" for none. The 1 is written: GSAS-II misreads "Na+". */
function chargeText(s: Species): string {
  const q = s.oxidationState;
  return q === undefined || q === 0 || !Number.isInteger(q) ? "" : `${Math.abs(q)}${q > 0 ? "+" : "-"}`;
}

/** A site's CIF type symbol: "Fe3+", "D", or the neutral element. */
export function cifTypeSymbol(site: Species, neutral = false): string {
  return `${isDeuterium(site) ? "D" : site.element}${neutral ? "" : chargeText(site)}`;
}

/** The sites whose type symbol does not say all, with what they are ("7Li1+"): the rows of `_materia_site_species`. */
export function speciesRows(sites: readonly AtomSite[], neutral = false): [string, string][] {
  return sites
    .filter((s) => s.isotope !== undefined || (neutral && chargeText(s) !== ""))
    .map((s) => [s.label, `${s.isotope ?? ""}${s.element}${chargeText(s)}`]);
}

const named = (sites: readonly AtomSite[]): string => sites.map((s) => `${s.label} (${s.isotope ?? ""}${s.element})`).join(", ");
/** The sites whose isotope a type symbol cannot name (D can). */
const isotopeSites = (structure: StructureModel): AtomSite[] => structure.sites.filter((s) => s.isotope !== undefined && !isDeuterium(s));

/** What the user has to know of a CIF: isotopes that another program does not read. Null when it holds everything. */
export function cifSpeciesNote(fileName: string, structure: StructureModel): string | null {
  const sites = isotopeSites(structure);
  if (sites.length === 0) return null;
  const more = sites.length > 1;
  return `“${fileName}” names ${more ? "isotopes" : "an isotope"}: ${named(sites)}. CIF has no item for ${more ? "them, so they are" : "it, so it is"} in MATERIA's own (_materia_site_species): another program reads the natural element.`;
}

/** The isotopes build_gpx.py sets in a phase: site label → mass number. None for X-ray data. */
export function gsas2Isotopes(structure: StructureModel, radiation: Radiation): [string, string][] {
  return radiation.kind === "xray" ? [] : isotopeSites(structure).map((s) => [s.label, String(s.isotope)]);
}

/** The phase's atom types that hold more than one isotope: GSAS-II cannot. */
function mixedTypes(structure: StructureModel): AtomSite[][] {
  const byType = new Map<string, AtomSite[]>();
  for (const s of structure.sites) byType.set(cifTypeSymbol(s), [...(byType.get(cifTypeSymbol(s)) ?? []), s]);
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
    // "LI7", "D"; a name of five characters ("GD160") loses its second letter, or takes the next free one.
    const full = key === "D" ? "D" : `${site.element.toUpperCase()}${site.isotope}`;
    const name = [full, ...[full[0]!, ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((c) => `${c}${site.isotope}`)].find((n) => n.length <= 4 && !taken.has(n))!;
    taken.add(name);
    names.set(key, { name, b: boundCoherentLength(site.element, site.isotope).re });
  }
  return { typeOf: (s) => names.get(keyOf(s) ?? "")?.name ?? s.element, lengths: [...names.values()] };
}

/** What the program of a bundle cannot hold of the sites' isotopes, for the README, the page and MCP. */
export function bundleSpeciesNotes(target: "fullprof" | "gsas2", phases: readonly StructureModel[], radiation: Radiation): string[] {
  if (radiation.kind === "xray") return [];
  if (target === "gsas2") {
    return phases.flatMap((p) => mixedTypes(p).map((sites) => `GSAS-II holds one isotope for each atom type of a phase, and ${p.name || p.id} has more of ${cifTypeSymbol(sites[0]!)}: ${named(sites)}. They are written as the natural element.`));
  }
  const absorbing = phases.flatMap((p) => p.sites).filter((s) => s.isotope !== undefined && boundCoherentLength(s.element, s.isotope).im !== 0);
  if (absorbing.length === 0) return [];
  return [`FullProf takes the real part of a neutron scattering length alone: the imaginary part of ${absorbing.map((s) => `${s.label} (${s.isotope}${s.element}), ${Math.abs(boundCoherentLength(s.element, s.isotope).im)} fm`).join("; ")}, is left out.`];
}

/** The README's lines on isotopes and charges; none when the sites have neither. */
export function speciesReadme(target: "fullprof" | "gsas2", phases: readonly StructureModel[], radiation: Radiation): string[] {
  const sites = phases.flatMap((p) => p.sites);
  const isotopes = sites.filter((s) => s.isotope !== undefined || s.element === "D");
  const charged = sites.filter((s) => chargeText(s) !== "");
  const out: string[] = [];
  if (isotopes.length > 0) {
    if (radiation.kind === "xray") out.push(`Isotopes: ${named(isotopes)}. X-rays do not see them, so nothing is set for them here.`);
    else if (target === "gsas2") {
      out.push(`Isotopes: ${named(isotopes)}. GSAS-II names deuterium by the atom type D;`, `build_gpx.py sets the others in the phase (General, Isotope). GSAS-II takes the scattering lengths from its own table, which can differ from the`, `fit's (Sears 1992) by some per cent. Without the script the others are the natural element.`);
    } else {
      out.push(`Isotopes: ${named(isotopes)}. Their scattering lengths (Sears 1992, as the fit used them) are in the`, `.pcr as additional scattering factors, in units of 1e-12 cm; the atoms name them in Typ.`);
    }
    out.push(...bundleSpeciesNotes(target, phases, radiation));
  }
  if (charged.length > 0 && (target === "fullprof" || radiation.kind === "xray")) {
    out.push(`Oxidation states: ${charged.map((s) => `${s.label} ${s.element}${chargeText(s)}`).join(", ")}. The atoms are written neutral, as the fit has them;`, `a magnetic phase needs the ion to choose its form factor.`);
  }
  return out.length > 0 ? ["", ...out] : [];
}
