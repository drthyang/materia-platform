import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import type { PowderPattern } from "@/core/diffraction/types";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { RefinementParameter } from "@/core/refinement/types";
import { parseCif } from "@/parsers/cif";
import { instrumentBank, parseInstrumentFile } from "@/parsers/instrument";
import { buildPowderSpec } from "@/app/powderSpec";
import { applyParameters } from "@/core/workflow/apply";
import { resolveTies } from "@/core/refinement/constraints";
import { buildPowderProblem, tofWidthsAt } from "@/core/workflow/powder";
import { refinementBundle } from "@/core/export/bundle";

/**
 * A classic GSAS time-of-flight `.prm` end to end (THY-88 item 6c): the page
 * built on it draws the pattern it draws on GSAS-II's own `.instprm` of the
 * same file, and the pattern GSAS-II calculates from the `.prm`.
 *
 * Files: scripts/tof-profile/fixtures/gsas-prm (synthetic, invented numbers).
 * `<name>.gsas2.instprm` is GSAS-II v5.11.0's own `.instprm` of `<name>.prm`:
 * GSASIIscriptable.load_iprms, then GSASIIfiles.WriteInstprm, every key it
 * reads written out (zeros included). testSupport/gsasPrmPattern.json is
 * GSAS-II's calculated pattern of silicon on three banks of those files
 * (functions 3, 1 and 4) and its reflection table; its provenance says how it
 * was made.
 */
const DIR = "scripts/tof-profile/fixtures/gsas-prm";
const T = 30_000;
const G2 = JSON.parse(readFileSync("src/testSupport/gsasPrmPattern.json", "utf8")) as {
  provenance: { structure: { cif: string; a: number; uiso: number } };
  cases: { file: string; bank: number; x: number[]; y: number[]; reflections: { d: number; pos: number; sig2: number; gam: number; alpha: number; beta: number; intensity: number }[] }[];
};
const structure = parseCif(G2.provenance.structure.cif, "si");
const B_TRUE = 8 * Math.PI ** 2 * G2.provenance.structure.uiso;
const valuesOf = (params: readonly RefinementParameter[]): Record<string, number> => Object.fromEntries(params.map((p) => [p.id, p.value]));
const bankOf = (file: string, bank: number): InstrumentParameters => instrumentBank(parseInstrumentFile(readFileSync(`${DIR}/${file}`, "utf8")), bank)!.parameters;
const patternOn = (x: readonly number[]): PowderPattern =>
  ({ id: "p", name: "p", xUnit: "tof", radiation: { kind: "neutron-tof" }, points: x.map((v) => ({ x: v, yObs: 100, sigma: 10 })) }) as PowderPattern;

/** The page's calculated pattern on an instrument: its rows as built on load, a unit scale, no background, the cell and B given. */
function pageCalc(inst: InstrumentParameters, pattern: PowderPattern) {
  const spec = buildPowderSpec(structure, pattern, inst, true, 1);
  const params = spec.params.map((p) => (p.kind === "scale" ? { ...p, value: 1 } : p.kind === "background" ? { ...p, value: 0 }
    : p.kind === "cellLength" ? { ...p, value: G2.provenance.structure.a } : p.kind === "bIso" ? { ...p, value: B_TRUE } : p));
  const y = buildPowderProblem(structure, pattern, params, spec.bindings, spec.profile).calculate(valuesOf(params));
  return { spec, params, y };
}

describe("a classic GSAS .prm and GSAS-II's own .instprm of it", () => {
  for (const [file, banks] of [["f3_one_bank", [1]], ["three_banks", [1, 2, 3]]] as const) {
    for (const bank of banks) {
      it(`${file}, bank ${bank}: the same instrument, the same rows' values, the same pattern bit for bit`, () => {
        const fromPrm = bankOf(`${file}.prm`, bank);
        const fromInstprm = bankOf(`${file}.gsas2.instprm`, bank);
        // Every field the same; where the .prm gives no term the .instprm has GSAS-II's 0.
        const a = fromPrm as unknown as Record<string, unknown>, b = fromInstprm as unknown as Record<string, unknown>;
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
          if (k === "name" || k === "facility") continue;
          expect(a[k] ?? 0, k).toEqual(b[k] ?? 0);
        }
        // GSAS-II's grid for the bank (bank 1 of the three-bank file is the one-bank file's instrument).
        const g = G2.cases.find((c) => c.file === `${file}.prm` && c.bank === bank) ?? G2.cases.find((c) => c.file === "f3_one_bank.prm")!;
        const pattern = patternOn(g.x);
        const p = pageCalc(fromPrm, pattern), q = pageCalc(fromInstprm, pattern);
        // The .prm's rows are the .instprm's, less the ones at 0 that the .prm does not give.
        const qv = valuesOf(q.params);
        for (const row of p.params) expect(qv[row.id], row.id).toBe(row.value);
        for (const row of q.params) if (!p.params.some((r) => r.id === row.id)) expect(row.value, row.id).toBe(0);
        expect(p.y.length).toBe(pattern.points.length);
        for (let i = 0; i < p.y.length; i++) if (!Object.is(p.y[i], q.y[i])) throw new Error(`point ${i}: ${p.y[i]} (.prm) vs ${q.y[i]} (.instprm)`);
        expect(Math.max(...p.y)).toBeGreaterThan(0);
      }, T);
    }
  }
});

describe("a classic GSAS .prm on the page against GSAS-II's own pattern of it", () => {
  for (const c of G2.cases) {
    const inst = bankOf(c.file, c.bank);
    const pattern = patternOn(c.x);

    it(`${c.file}, bank ${c.bank}: position, α, β, σ² and γ of every reflection equal GSAS-II's own reflection table`, () => {
      const { spec, params } = pageCalc(inst, pattern);
      const applied = applyParameters(structure, spec.bindings, resolveTies(params, valuesOf(params)));
      let worst = 0;
      for (const r of c.reflections) {
        const w = tofWidthsAt(applied, r.d);
        const pos = applied.tof!.difC * r.d + applied.tof!.difA * r.d ** 2 + applied.tof!.difB / r.d + applied.zeroShift;
        for (const [got, want] of [[pos, r.pos], [w.alpha, r.alpha], [w.beta, r.beta], [w.sig2, r.sig2], [w.gamma, r.gam]] as const) {
          worst = Math.max(worst, Math.abs(got - want) / Math.abs(want));
        }
      }
      console.log(`${c.file} bank ${c.bank}: reflection table, largest relative difference ${worst.toExponential(2)}`);
      expect(worst).toBeLessThan(1e-9);
    }, T);

    it(`${c.file}, bank ${c.bank}: the calculated pattern is GSAS-II's on its own points, up to one scale`, () => {
      const { y } = pageCalc(inst, pattern);
      let sxy = 0, sxx = 0;
      y.forEach((v, i) => { sxy += v * c.y[i]!; sxx += v * v; });
      const k = sxy / sxx;
      const top = Math.max(...c.y);
      let worst = 0;
      y.forEach((v, i) => { worst = Math.max(worst, Math.abs(k * v - c.y[i]!) / top); });
      console.log(`${c.file} bank ${c.bank}: largest difference ${(100 * worst).toFixed(4)} % of the top`);
      // The tolerance of the .instprm path's comparison with GSAS-II's pattern (mcp/tofFileProfileMcp.test.ts).
      expect(worst).toBeLessThan(0.003);
    }, T);
  }
});

describe("the GSAS-II bundle of a classic GSAS .prm session", () => {
  /** The key:value pairs of one bank of an .instprm (the block under `#Bank n:`, or the whole file). */
  const pairs = (text: string, bank?: number): Map<string, string> => {
    const lines = text.split(/\r?\n/);
    const start = bank === undefined ? 0 : lines.findIndex((l) => l.startsWith(`#Bank ${bank}:`)) + 1;
    const out = new Map<string, string>();
    for (const l of lines.slice(start)) {
      if (l.startsWith("#")) { if (bank !== undefined) break; continue; }
      const m = l.trim().match(/^([^:]+):(.*)$/);
      if (m) out.set(m[1]!, m[2]!.trim());
    }
    return out;
  };

  for (const [file, bank] of [["f3_one_bank", 1], ["three_banks", 2], ["three_banks", 3]] as const) {
    it(`${file}, bank ${bank}: the generated .instprm is GSAS-II's own reading of the .prm, key for key`, () => {
      const text = readFileSync(`${DIR}/${file}.prm`, "utf8");
      const inst = bankOf(`${file}.prm`, bank);
      const g = G2.cases.find((c) => c.file === `${file}.prm` && c.bank === bank)!;
      const pattern = patternOn(g.x);
      const spec = buildPowderSpec(structure, pattern, inst, true, 1);
      const entries = refinementBundle("gsas2", structure, pattern, {
        name: "si", params: spec.params, bindings: spec.bindings, instrument: inst, rawInstrument: { name: `${file}.prm`, text, bank },
      });
      const written = pairs(String(entries.find((e) => e.name === "si.instprm")!.data));
      const gsas2 = pairs(readFileSync(`${DIR}/${file}.gsas2.instprm`, "utf8"), file === "three_banks" ? bank : undefined);
      for (const [key, want] of gsas2) {
        if (key === "InstrName") continue; // a sample record GSAS-II writes beside the instrument
        expect(written.has(key), key).toBe(true);
        const w = Number(want);
        if (Number.isNaN(w)) expect(written.get(key), key).toBe(want);
        else expect(Number(written.get(key)), key).toBe(w);
      }
      // The original ships beside it, untouched.
      expect(String(entries.find((e) => e.name === `${file}.prm`)!.data)).toBe(text);
    }, T);
  }
});

describe("the FullProf bundle of a classic GSAS .prm session", () => {
  it("carries the bank's 2θ, as it does from an .instprm", () => {
    const text = readFileSync(`${DIR}/three_banks.prm`, "utf8");
    const inst = bankOf("three_banks.prm", 2);
    const g = G2.cases.find((c) => c.file === "three_banks.prm" && c.bank === 2)!;
    const pattern = patternOn(g.x);
    const spec = buildPowderSpec(structure, pattern, inst, true, 1);
    const pcr = String(refinementBundle("fullprof", structure, pattern, {
      name: "si", params: spec.params, bindings: spec.bindings, instrument: inst, rawInstrument: { name: "three_banks.prm", text, bank: 2 },
    }).find((e) => e.name === "si.pcr")!.data);
    const lines = pcr.split("\n");
    const at = lines.findIndex((l) => /2ThetaBank|TOF-theta/i.test(l));
    expect(at).toBeGreaterThan(0);
    expect(Number(lines[at + 1]!.trim().split(/\s+/).at(-1))).toBe(150);
  }, T);
});
