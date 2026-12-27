import { describe, expect, it } from "vitest";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { FileSays } from "@/app/pageRadiation";
import { corundumPage } from "@/testSupport/scPages";
import { pageView, singleCrystalPage, withDataset, withRadiation, workspaceOf, type SingleCrystalPageModel as Page } from "@/app/singleCrystalPage";

/**
 * Another radiation on the single-crystal page, by file or by hand: the probe
 * and wavelength the reflections are read with, and what follows on the page.
 * The rules R1 to R8 are in docs/reports/2026-12-26-new-data-after-project.md.
 */

const MODULATED = { kText: ["1/4", "0", "1/4"], ionState: {}, moment: 1, seed: 1, restarts: 8 } as const;
const { structure, dataset } = corundumPage({ dMin: 1 });
let count = 0;
type Said = { readonly data: SingleCrystalDataset; readonly says?: FileSays };
const file = (kind: "xray" | "neutron", wavelength: number, says?: FileSays, d = dataset): Said => ({ data: { ...d, id: `f${++count}`, radiation: kind === "xray" ? { kind, wavelength, polarization: 0.5 } : { kind, wavelength } }, ...(says ? { says } : {}) });
/** What the loader makes of each kind of file (loadData.test.ts). */
const bare = () => file("neutron", 1.54);
const int = () => file("neutron", 1, "format");
const xrayCif = (wavelength = 0.71073) => file("xray", wavelength, "full");
const xrayNoWave = () => file("xray", 0.71073, "probe");
const neutronCif = (wavelength = 2.5) => file("neutron", wavelength, "full");
const neutronNoWave = () => file("neutron", 1.54, "probe");
const ins = () => file("xray", 0.8, "wavelength");
const open = (f: Said, instrumentProbe?: "xray" | "neutron"): Page => singleCrystalPage(structure, f.data, { fileSays: f.says, instrumentProbe });
const load = (m: Page, f: Said, instrument?: "xray" | "neutron"): Page => withDataset(m, f.data, f.says, instrument);
const saved = (m: Page) => JSON.parse(JSON.stringify(workspaceOf(m, { modulated: MODULATED }))) as ReturnType<typeof workspaceOf>;
const again = (m: Page): Page => { const ws = saved(m); return singleCrystalPage(m.loaded, ws.dataset, { restore: ws }); };
const at = (m: Page) => [m.probe, pageView(m).baseWavelength];

/** Each way a page goes on: as it is, or saved and opened. */
const ways = [["in use", (m: Page) => m], ["saved and opened between any two steps", again]] as const;

describe.each(ways)("probe and wavelength, %s", (_, on) => {
  const after = (first: Page, ...steps: ((m: Page) => Page)[]): (string | number)[] => at(steps.reduce((m, f) => on(f(m)), on(first)));

  it("a typed wavelength belongs to its probe (R2)", () => {
    const steps = [(m: Page) => withRadiation(m, { wavelength: 1.1 }), (m: Page) => load(m, xrayNoWave()), (m: Page) => withRadiation(m, { wavelength: 0.5 })];
    expect(after(open(bare()), ...steps.slice(0, 2))).toEqual(["xray", 0.71073]);
    expect(after(open(bare()), ...steps, (m) => load(m, xrayNoWave()))).toEqual(["xray", 0.5]);
    expect(after(open(bare()), ...steps, (m) => load(m, bare()))).toEqual(["neutron", 1.1]);
    expect(after(open(bare()), ...steps, (m) => load(m, bare()), (m) => withRadiation(m, { probe: "xray" }))).toEqual(["xray", 0.5]);
    // A file that names probe and wavelength goes first, and replaces nothing.
    expect(after(open(bare()), ...steps, (m) => load(m, xrayCif(0.8)))).toEqual(["xray", 0.8]);
    expect(after(open(bare()), ...steps, (m) => load(m, xrayCif(0.8)), (m) => load(m, xrayNoWave()))).toEqual(["xray", 0.5]);
    expect(after(open(bare()), ...steps, (m) => load(m, neutronCif()), (m) => withRadiation(m, { probe: "xray" }))).toEqual(["xray", 0.5]);
    expect(after(open(bare()), ...steps, (m) => load(m, neutronCif()), (m) => withRadiation(m, { probe: "xray" }), (m) => withRadiation(m, { probe: "neutron" }))).toEqual(["neutron", 2.5]);
    // Typed over what the file names: for that file and the ones after.
    expect(after(open(neutronCif()), (m) => withRadiation(m, { wavelength: 1.3 }))).toEqual(["neutron", 1.3]);
    expect(after(open(neutronCif()), (m) => withRadiation(m, { wavelength: 1.3 }), (m) => load(m, bare()))).toEqual(["neutron", 1.3]);
  });

  it("a page opened on X-ray data gives a bare file X-rays at the same wavelength, never 1.54 Å (R1, R2)", () => {
    for (const first of [xrayCif(0.56), file("xray", 0.56, "probe"), file("xray", 0.56, "wavelength")]) {
      expect(after(open(first), (m) => load(m, bare()))).toEqual(["xray", 0.56]);
      expect(after(open(first), (m) => load(m, neutronCif()), (m) => load(m, bare()))).toEqual(["xray", 0.56]);
      expect(after(open(first), (m) => load(m, xrayCif(0.8)), (m) => load(m, bare()), (m) => load(m, bare()))).toEqual(["xray", 0.56]);
      // Neutron formats are neutron data, for that file.
      expect(after(open(first), (m) => load(m, int()))).toEqual(["neutron", 1]);
      expect(after(open(first), (m) => load(m, int()), (m) => load(m, bare()))).toEqual(["xray", 0.56]);
      // Set to X-rays by the user: also a neutron format, as before; then its own wavelength counts, as before.
      expect(after(open(first), (m) => withRadiation(m, { probe: "neutron" }), (m) => withRadiation(m, { probe: "xray" }), (m) => load(m, int()))[0]).toBe("xray");
      expect(after(open(first), (m) => withRadiation(m, { probe: "neutron" }), (m) => load(m, bare()))).toEqual(["neutron", 1.54]);
    }
  });

  it("the probe set by hand goes before the file the page was opened on (R1)", () => {
    expect(after(open(bare()), (m) => load(m, xrayCif()), (m) => load(m, bare()))).toEqual(["neutron", 1.54]);
    expect(after(open(bare()), (m) => load(m, xrayCif()), (m) => load(m, int()))).toEqual(["neutron", 1]);
    expect(after(open(bare()), (m) => withRadiation(m, { probe: "xray" }), (m) => load(m, neutronNoWave()), (m) => load(m, bare()))[0]).toBe("xray");
    expect(after(open(bare()), (m) => load(m, neutronCif()), (m) => withRadiation(m, { probe: "xray" }), (m) => load(m, bare()))[0]).toBe("xray");
    // Time of flight is neutrons too: a CIF that names neutrons alone leaves it.
    expect(after(open(bare()), (m) => withRadiation(m, { probe: "neutron-tof" }), (m) => load(m, neutronNoWave()))[0]).toBe("neutron-tof");
    expect(after(open(bare()), (m) => withRadiation(m, { probe: "neutron-tof" }), (m) => load(m, xrayCif()), (m) => load(m, bare()))[0]).toBe("neutron-tof");
  });

  it("a neutron CIF, then a bare file beside a SHELX .ins: the page's neutrons at the .ins wavelength, as before", () => {
    expect(after(open(neutronCif()), (m) => load(m, ins()))).toEqual(["neutron", 0.8]);
    expect(after(open(bare()), (m) => load(m, ins()))).toEqual(["neutron", 0.8]);
    expect(after(open(xrayCif(0.56)), (m) => load(m, ins()))).toEqual(["xray", 0.8]);
  });
});

describe("an instrument beside the page (R1)", () => {
  it("chosen before or after the page: it goes before the file the page was opened on, and after the user", () => {
    expect(at(open(xrayCif(), "neutron"))).toEqual(["xray", 0.71073]);
    expect(at(load(open(xrayCif(), "neutron"), bare(), "neutron"))).toEqual(["neutron", 1.54]);
    expect(at(load(again(open(xrayCif(), "neutron")), bare()))).toEqual(["neutron", 1.54]);
    expect(at(load(open(xrayCif()), bare(), "neutron"))).toEqual(["neutron", 1.54]);
    expect(at(load(open(bare(), "xray"), int(), "xray"))[0]).toBe("xray");
    expect(at(load(open(bare()), int(), "xray"))[0]).toBe("xray");
    // X-rays from an X-ray CIF alone do not hold for a neutron format; an X-ray instrument's do.
    expect(at(load(open(xrayCif()), int(), "xray"))[0]).toBe("xray");
    expect(at(load(withRadiation(open(bare()), { probe: "xray" }), bare(), "neutron"))[0]).toBe("xray");
  });
});

describe("the page's own radiation in a project (R8)", () => {
  it("is written only where probe, wavelength and reflections do not tell it", () => {
    for (const m of [open(bare()), open(int()), open(xrayCif()), open(neutronCif()), withRadiation(open(bare()), { probe: "xray" }), withRadiation(open(bare()), { wavelength: 1.1 }), load(open(bare()), bare()), load(open(xrayCif()), xrayCif())])
      expect(saved(m)).not.toHaveProperty("pageRadiation");
    expect(saved(load(withRadiation(open(bare()), { wavelength: 1.1 }), xrayCif())).pageRadiation).toEqual({ probe: "neutron", from: "file", typed: { neutron: 1.1 } });
    expect(saved(load(open(xrayCif()), bare())).pageRadiation).toEqual({ probe: "xray", from: "file", wavelength: 0.71073, typed: {} });
  });

  it("a damaged entry opens as a project without it", () => {
    const named = saved(load(open(bare()), xrayCif()));
    const { pageRadiation: _, ...without } = named;
    const next = (ws: unknown) => at(load(singleCrystalPage(structure, named.dataset, { restore: ws as typeof named }), bare()));
    expect(next(named)).toEqual(["neutron", 1.54]);
    const plain = next(without);
    for (const bad of [null, 3, "xray", [], {}, { probe: "electron", typed: { xray: 0.5 } }]) expect(next({ ...without, pageRadiation: bad }), JSON.stringify(bad)).toEqual(plain);
    expect(next({ ...without, pageRadiation: { probe: "neutron", from: 3, wavelength: "x", typed: { neutron: -1, xray: null }, fileWavelength: 7 } })).toEqual(["neutron", 1.54]);
  });
});
