import { describe, expect, it } from "vitest";
import type { StructureModel } from "@/core/crystal/types";
import type { SingleCrystalDataset } from "@/core/diffraction/types";
import type { RefinementParameter } from "@/core/refinement/types";
import type { FileSays } from "@/app/pageRadiation";
import { chiralPage, corundumPage, pyridylPage } from "@/testSupport/scPages";
import { fileRefusal, liveStateOf, pageView, singleCrystalPage, withAdpModel, withDataset, withFixed, withHand, withMerged, withOmitted, withOutlierFilter, withRadiation, withResolution, withRiding, withTwinLaws, withWeighting, workspaceOf, type SingleCrystalPageModel as Page } from "@/app/singleCrystalPage";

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

describe("hydrogens after a change of radiation, saved and opened (R5)", () => {
  const { structure: pyridyl, dataset: measured } = pyridylPage({ dMin: 1 });
  const on = (kind: "xray" | "neutron") => file(kind, 0.8, "full", measured);
  const start = (from: "xray" | "neutron"): Page => { const f = on(from); return singleCrystalPage(pyridyl, f.data, { fileSays: f.says }); };
  const rows = (m: Page) => m.params.map((p) => ({ id: p.id, value: p.value + 0, fixed: p.fixed }));
  const fc = (m: Page) => pageView(m).comparison.rows.map((r) => r.fcSq);
  const isH = (p: RefinementParameter) => (p.kind === "bIso" || p.kind === "uAniso") && /_H/.test(p.id);
  const same = (m: Page) => { expect(rows(again(m))).toEqual(rows(m)); expect(fc(again(m))).toEqual(fc(m)); expect(fc(again(again(m)))).toEqual(fc(m)); };

  it.each(["xray", "neutron"] as const)("their rows and the intensities stay, the ADPs chosen on %s", (from) => {
    const to = from === "xray" ? "neutron" : "xray";
    for (const change of [(m: Page) => load(m, on(to)), (m: Page) => withRadiation(m, { probe: to })]) {
      const chosen = change(withAdpModel(start(from), true));
      const m = { ...chosen, params: chosen.params.map((p) => (isH(p) ? { ...p, value: p.value + 0.001 } : p)) };
      expect(m.params.some((p) => isH(p) && p.kind === (from === "xray" ? "bIso" : "uAniso"))).toBe(true);
      same(m);
      // Riding, then on their own again after opening: the same kind of rows.
      const riding = withRiding(m, true).model;
      same(riding);
      const back = (x: Page) => withRiding(x, false).model.params.filter(isH).map((p) => p.id);
      expect(back(again(riding))).toEqual(back(riding));
      expect(saved(m).pageRadiation).toMatchObject({ hydrogensIsotropic: from === "xray" });
    }
  });

  it.each([["xray", "neutron"], ["neutron", "xray"], ["neutron", "neutron"], ["xray", "xray"]] as const)("one shared U: the same intensities (ADPs chosen on %s, then %s)", (from, to) => {
    const shared = withRiding(withAdpModel(start(from), true), true, { sharedU: [["H7A", "H7B", "H7C"]] }).model;
    const at0 = { ...shared, params: shared.params.map((p) => (p.id === "B_shared_1" ? { ...p, value: 0.6 } : p)) };
    same(at0);
    same(withRadiation(at0, { probe: to }));
  });

  it("a project without a change of radiation is written as before", () => {
    for (const from of ["xray", "neutron"] as const) expect(saved(withAdpModel(start(from), true))).not.toHaveProperty("pageRadiation");
  });
});

describe("the overall scale after a change of radiation (R3), the refined values (R4)", () => {
  const at0 = (kind: "xray" | "neutron", says: FileSays = "full", d = dataset) => file(kind, 0.8, says, d);
  /** Reflections as this radiation would give them at the scale `k`, one in 40 of them wrong. */
  const made = (kind: "xray" | "neutron", k: number, bad = 1.3, d = dataset): SingleCrystalDataset => {
    const m = singleCrystalPage(structure, at0(kind, "full", d).data, { fileSays: "full" });
    const { rows } = pageView(m).comparison;
    const k0 = value(m, "scale");
    return { ...d, reflections: d.reflections.map((r, i) => { const iObs = (k * rows[i]!.fcSq) / k0; const sigma = 0.02 * iObs + 0.1 * k; return { ...r, sigma, iObs: iObs * (i % 40 === 0 ? bad : 1) + sigma * Math.sin(7 * i) }; }) };
  };
  const value = (m: Page, id: string): number => m.params.find((p) => p.id === id)!.value;
  /** Σw·Fo²·c / Σw·c² over these reflections, written out. */
  const best = (m: Page, over: SingleCrystalDataset): number => {
    const kept = new Set(over.reflections);
    let [num, den] = [0, 0];
    pageView(m).probedDataset.reflections.forEach((r, i) => {
      if (!kept.has(r)) return;
      const c = pageView(m).fullComparison.rows[i]!.fcSq / value(m, "scale"), w = 1 / r.sigma! ** 2;
      num += w * r.iObs * c; den += w * c * c;
    });
    return num / den;
  };
  const scaled = (m: Page, k: number): Page => ({ ...m, params: m.params.map((p) => (p.id === "scale" ? { ...p, value: k } : p)) });
  const [neutrons, xrays] = [made("neutron", 5), made("xray", 0.02)];
  const change = { "by hand": (m: Page) => withRadiation(m, { probe: "xray" }), "by file": (m: Page) => load(m, at0("xray", "full", xrays)) } as const;

  it.each(["by hand", "by file"] as const)("%s, free: the best value of what the filter leaves at the best value of all", (how) => {
    for (const cutoffSigma of [0, 2, 3, 6]) {
      for (const setUp of [(m: Page) => m, (m: Page) => withMerged(m, true), (m: Page) => withResolution(m, { dMin: 1.2 }), (m: Page) => withTwinLaws(m, [{ matrix: [[0, 1, 0], [1, 0, 0], [0, 0, -1]] }]), (m: Page) => withWeighting(m, { a: 0.05, b: 0 })]) {
        const page = withOutlierFilter(setUp(singleCrystalPage(structure, at0("neutron", "full", neutrons).data)), { on: cutoffSigma > 0, cutoffSigma });
        // By hand the wavelength, which these neutron data still fit.
        const m = how === "by hand" ? withRadiation(page, { wavelength: 1.1 }) : change[how](page);
        const all = scaled(m, best(m, pageView(m).keptDataset));
        expect(value(m, "scale") / best(all, pageView(all).activeDataset)).toBeCloseTo(1, 10);
        expect(pageView(m).activeDataset.reflections.length).toBeGreaterThan(0.8 * pageView(m).keptDataset.reflections.length);
        expect(m.result).toBeNull();
      }
    }
  });

  it.each([2, 3])("X-rays and back by hand, the filter at %s σ: the same reflections as before", (cutoffSigma) => {
    const page = withOutlierFilter(scaled(singleCrystalPage(structure, at0("neutron", "full", neutrons).data), 5), { on: true, cutoffSigma });
    const back = withRadiation(withRadiation(page, { probe: "xray" }), { probe: "neutron" });
    expect(value(back, "scale") / 5).toBeCloseTo(1, 1);
    expect(pageView(back).activeDataset.reflections.length).toBeGreaterThan(0.9 * pageView(page).activeDataset.reflections.length);
  });

  describe("a few grossly wrong measurements pull the best value of all so far that the filter leaves less than half", () => {
    // Every 30th measurement is five times too strong, as a file has it: 7 of 181.
    const wrong = (kind: "xray" | "neutron", k: number): SingleCrystalDataset => {
      const d = made(kind, k);
      return { ...d, reflections: d.reflections.map((r, i) => (i % 30 === 0 ? { ...r, iObs: 5 * r.iObs } : r)) };
    };
    const start = (setUp: (m: Page) => Page = (m) => m): Page => withOutlierFilter(scaled(setUp(singleCrystalPage(structure, at0("neutron", "full", wrong("neutron", 5)).data)), 5), { on: true, cutoffSigma: 2 });
    const left = (m: Page): number => pageView(m).activeDataset.reflections.length / pageView(m).keptDataset.reflections.length;

    it.each([
      ["another wavelength", 5, (m: Page) => withRadiation(m, { wavelength: 1.1 })],
      ["X-rays and back by hand", 5, (m: Page) => withRadiation(withRadiation(m, { probe: "xray" }), { probe: "neutron" })],
      ["an X-ray file", 0.02, (m: Page) => load(m, at0("xray", "full", wrong("xray", 0.02)))],
      ["an X-ray file, and the neutron file again", 5, (m: Page) => load(load(m, at0("xray", "full", wrong("xray", 0.02))), at0("neutron", "full", wrong("neutron", 5)))],
    ] as const)("%s: the middle ratio of observed to calculated starts the filter, then the best value of what it leaves", (_, k, step) => {
      for (const setUp of [(m: Page) => m, (m: Page) => withTwinLaws(m, [{ matrix: [[0, 1, 0], [1, 0, 0], [0, 0, -1]] }])]) {
        const m = step(start(setUp));
        expect(left(scaled(m, best(m, pageView(m).keptDataset)))).toBeLessThan(0.5);
        expect(left(m)).toBeGreaterThan(0.8);
        expect(value(m, "scale") / k).toBeCloseTo(1, 1);
      }
    });
  });

  it.each(["by hand", "by file"] as const)("%s, held: it stays, there and back", (how) => {
    for (const page of [singleCrystalPage(structure, at0("neutron", "full", neutrons).data), withMerged(singleCrystalPage(structure, at0("neutron", "full", neutrons).data), true)]) {
      const held = withFixed(scaled(page, 7), [{ id: "scale", fixed: true }]);
      const there = change[how](held);
      expect(there.probe).toBe("xray");
      expect(value(there, "scale")).toBe(7);
      expect(value(withRadiation(there, { probe: "neutron" }), "scale")).toBe(7);
      expect(value(load(there, at0("neutron", "full", neutrons)), "scale")).toBe(7);
    }
  });

  it("the same radiation leaves the scale alone, by file and by hand", () => {
    const page = scaled(singleCrystalPage(structure, at0("neutron", "full", neutrons).data), 1.7);
    expect(value(load(page, at0("neutron", "full", made("neutron", 9))), "scale")).toBe(1.7);
    expect(withRadiation(page, { probe: "neutron" })).toBe(page);
    expect(withRadiation(page, { wavelength: 0.8 })).toBe(page);
  });

  it("batch scales stay, and the refined values with them", () => {
    const c = corundumPage({ dMin: 1, batches: [1, 0.5] });
    const page = singleCrystalPage(c.structure, at0("neutron", "full", c.dataset).data);
    const m = { ...page, params: page.params.map((p) => ({ ...p, value: p.kind === "batchScale" ? 0.5 : p.value * 1.01 + (p.kind === "extinction" ? 0.3 : 0) })) };
    for (const there of [withRadiation(m, { probe: "xray" }), load(m, at0("xray", "full", c.dataset))]) {
      const others = (x: Page) => x.params.filter((p) => p.id !== "scale").map(({ id, value: v, fixed }) => ({ id, v, fixed }));
      expect(others(there)).toEqual(others(m));
      expect(others(withRadiation(there, { probe: "neutron" }))).toEqual(others(m));
      expect(value(withRadiation(m, { probe: "xray" }), "scale")).not.toBe(value(m, "scale"));
    }
  });

  it("omitted reflections stay out, and an inverted model stays inverted", () => {
    const [first] = neutrons.reflections;
    const page = withOmitted(singleCrystalPage(structure, at0("neutron", "full", neutrons).data), [{ h: first!.h, k: first!.k, l: first!.l }]);
    const there = withRadiation(page, { probe: "xray" });
    expect(there.omitted).toEqual(page.omitted);
    expect(value(there, "scale") / best(there, pageView(there).keptDataset)).toBeCloseTo(1, 10);
    const chiral = chiralPage();
    const turned = withHand(singleCrystalPage(chiral.structure, at0("xray", "full", chiral.dataset).data)).model;
    expect(withRadiation(turned, { probe: "neutron" }).inverted).toBe(turned.inverted);
  });
});

describe("elements without a value for the new radiation (R7)", () => {
  const { structure: pyridyl, dataset: measured } = pyridylPage({ dMin: 1.2 });
  const withSite = (label: string, element: string, isotope?: number): StructureModel => ({ ...pyridyl, sites: pyridyl.sites.map((x) => (x.label === label ? { ...x, element, ...(isotope !== undefined ? { isotope } : {}) } : x)) });
  const neutron = (x: StructureModel) => singleCrystalPage(x, file("neutron", 0.8, "full", measured).data);
  const fc = (m: Page) => pageView(m).comparison.rows.map((r) => r.fcSq);

  it.each([["D", undefined], ["H", 2]] as const)("%s %s is read as H for X-rays, by file and by hand, and stays in the model", (element, isotope) => {
    const model = withSite("H3", element, isotope);
    for (const change of [(m: Page) => withRadiation(m, { probe: "xray" }), (m: Page) => load(m, file("xray", 0.8, "full", measured))]) {
      const there = change(neutron(model));
      expect(fc(there)).toEqual(fc(change(neutron(pyridyl))));
      expect(pageView(there).refinedStructure.sites.find((x) => x.label === "H3")).toMatchObject({ element, ...(isotope ? { isotope } : {}) });
      expect(fc(neutron(model))).not.toEqual(fc(neutron(pyridyl)));
      expect(pageView(withRadiation(there, { probe: "neutron" })).fitStructure).toEqual(pageView(neutron(model)).fitStructure);
    }
  });

  it.each([["Pu", undefined, "neutron", "Pu"], ["Pu", 241, "neutron", "241Pu"], ["Es", undefined, "neutron", "Es"], ["T", undefined, "neutron", "T"], ["T", undefined, "xray", "T"], ["Es", undefined, "xray", "Es"]] as const)("%s %s has none for %s: refused by name", (element, isotope, to, name) => {
    const model = withSite("H3", element, isotope);
    // A page of such a structure: a project saved on the other radiation, whose numbers are not asked for here.
    const page: Page = { ...neutron(pyridyl), loaded: model, probe: to === "xray" ? "neutron" : "xray" };
    const text = new RegExp(`^MATERIA has no .* for ${name}, so .* cannot be used`);
    expect(() => withRadiation(page, { probe: to })).toThrow(text);
    expect(fileRefusal(page, file(to, 0.8, "full", measured).data, "full")).toMatch(text);
  });

  it("an isotope the tables have is not refused, and a file at the present radiation is asked too", () => {
    expect(fileRefusal(neutron(withSite("H3", "Pu", 239)), file("neutron", 0.8, "full", measured).data, "full")).toBeNull();
    expect(fileRefusal(neutron(pyridyl), file("xray", 0.8, "full", measured).data, "full")).toBeNull();
  });
});

it("the Copilot is told the wavelength another probe would have", () => {
  const m = withRadiation(load(withRadiation(open(bare()), { wavelength: 1.1 }), xrayNoWave()), { wavelength: 0.5 });
  const on = liveStateOf(load(m, bare()), { busy: false }).wavelengthOn!;
  expect([on("neutron"), on("xray")]).toEqual([1.1, 0.5]);
});
