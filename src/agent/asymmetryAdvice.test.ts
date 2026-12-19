/**
 * diagnose_fit's asymmetry advice on the page (THY-88): with the correction's
 * rows there already (a load whose instrument file gives S/L and H/L switches
 * it on) it says to free S/L; with the correction off it says to switch it on.
 */
import { describe, it, expect } from "vitest";
import { buildPowderSpec } from "@/app/powderSpec";
import { loadedSession, type Session } from "@/app/powderSession";
import { withCorrections } from "@/app/powderPage";
import { exampleStructure } from "@/examples/mn3ga";
import { powderCurves } from "@/core/workflow/powder";
import type { InstrumentParameters } from "@/core/diffraction/instrument";
import type { PowderPattern } from "@/core/diffraction/types";
import { executor, fakeHost, sessionPort } from "@/testSupport/agentHeadless";

const WAVELENGTH = 1.909;
/** D1A's profile, with S/L = H/L = 0.01 in the file: the asymmetry is on from the load. */
const D1A: InstrumentParameters = { kind: "constantWavelength", radiationKind: "neutron", wavelength: WAVELENGTH, zero: 0, u: 1963, v: -4217, w: 3613, x: 0, y: 0, asymmetry: { sl: 0.01, hl: 0.01 } };
const structure = exampleStructure();
const grid: PowderPattern = {
  id: "p", name: "sim", xUnit: "twoTheta", radiation: { kind: "neutron", wavelength: WAVELENGTH }, wavelength: WAVELENGTH,
  points: Array.from({ length: 2800 }, (_, i) => ({ x: 10 + i * 0.05, yObs: 0 })),
};

/** The pattern of the model with S/L = H/L = 0.06, scaled to 20 000 counts at the top, with seeded counting noise. */
function observed(): { pattern: PowderPattern; scale: number } {
  const spec = buildPowderSpec(structure, grid, D1A, true, 4, {}, "isotropic", { asymmetry: true });
  const truth = spec.params.map((p) => (p.id === "scale" ? { ...p, value: 1 } : p.id === "bkg0" ? { ...p, value: 50 } : p.kind === "background" ? { ...p, value: 0 } : p.id === "asymSL" ? { ...p, value: 0.06 } : p));
  const y = powderCurves(structure, grid, truth, spec.bindings, spec.profile).yCalc;
  const k = 20000 / Math.max(...y);
  let state = 11;
  const u = (): number => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  const noise = (): number => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
  return {
    scale: k,
    pattern: { ...grid, points: grid.points.map((p, i) => ({ ...p, yObs: k * y[i]! + Math.sqrt(Math.max(k * y[i]!, 1)) * noise(), sigma: Math.sqrt(Math.max(k * y[i]!, 1)) })) },
  };
}

/** The page on those data, every row at its true value but the asymmetry (the file's 0.01, or off). */
function page(on: boolean): Session {
  const { pattern, scale } = observed();
  const loaded = loadedSession(structure, pattern, D1A);
  const s = on ? loaded : withCorrections(loaded, { asymmetry: false }, D1A);
  return { ...s, powderParams: s.powderParams.map((p) => (p.id === "scale" ? { ...p, value: scale } : p.id === "bkg0" ? { ...p, value: scale * 50 } : p.kind === "background" ? { ...p, value: 0 } : p)) };
}

const asymmetryAction = async (s: Session): Promise<string | undefined> => {
  const { ex } = executor(fakeHost(sessionPort(s, D1A).port).host, true);
  const dx = JSON.parse((await ex.run("diagnose_fit", {})).text) as { causes: { cause: string; action: string }[] };
  return dx.causes.find((c) => c.cause === "asymmetry")?.action;
};

describe("diagnose_fit's asymmetry advice on the page", () => {
  it("with the asymmetry on from the load: free S/L", async () => {
    const s = page(true);
    expect(s.corrections).toEqual({ asymmetry: true });
    const action = await asymmetryAction(s);
    expect(action).toMatch(/the correction is on already, so free S\/L \(set_free\) and refine it with the profile/);
    expect(action).not.toMatch(/set_corrections/);
  });

  it("with the asymmetry off: switch it on", async () => {
    expect(await asymmetryAction(page(false))).toMatch(/add the asymmetry correction \(set_corrections asymmetry\)/);
  });
});
