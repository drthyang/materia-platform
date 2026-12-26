import { describe, it, expect } from "vitest";
import { parsePdfData, looksLikePdf, classifyReducedKind } from "@/parsers/pdfData";
import { dataExists, readData, LOCAL_DATA, LOCAL_REFERENCES } from "@/testSupport/data";
import type { StructureModel, AtomSite, UnitCell } from "@/core/crystal/types";
import { IDENTITY3 } from "@/core/math/mat3";
import { expandStructureAtoms } from "@/core/diffraction/structureFactor";
import { computeGofR, makeRGrid } from "@/core/pdf/forwardModel";
import { bandLimit } from "@/core/pdf/termination";
import { sigmaFFromSigmaS, sineTransformOperator, sineTransformSigma, fOfQFromSOfQ, sineTransform, defaultTransformGrid } from "@/core/totalscattering/fourier";

const DIFFPY_XRAY = `[DEFAULT]

version = diffpy.pdfgetx-2.2.1

mode = xray
composition = Ni
qmaxinst = 33.5
qmin = 0.5
qmax = 27
rmin = 0
rmax = 100
rstep = 0.01
rpoly = 0.8

#### start data
#S 1
#L r(Å)  G(Å$^{-2}$)
0 0
0.01 0.251
0.02 0.497
0.03 0.736
`;

const MANTID_NEUTRON = `#Comment: neutron, Qmin=0.85, Qmax=31.25
##### start data
#S 1 - PDF from Mantid 6.10.0.1
#L r G(r) dr dG(r)
  0.015  1012.5  0  0.0315
  0.025  1987.25  0  0.0625
  0.185  -385.5  0  0.1125
`;

// The layout of a PDFgetN file (LaMnO₃ at 300 K on NPDF, the PDFgui tutorial
// data): a run log whose bank and multiplier tables start with numbers, the
// instrument named as `machine=npdf`, and never the word for the radiation.
const PDFGETN = `History written: Fri Apr 30 13:05:36 2004
##### Run Information     runCorrection=T
prep=gsas     machine=npdf
run=300K     background=npdf_00907
##### Sample Material     numElements=3     NormLaue=0.47445
Element relAtomNum atomMass atomCoherCS atomIncoherCS atomAbsorpCS
   O        0.6000   15.999      4.2320        0.0008      0.00019
  Mn        0.2000   54.931     -1.7500        0.4000     13.30000
##### Banks=6  deltaQ=0.01  matchRef=0  matchScal=T  matchOffset=T
bank   angle   blendQmin   blendQmax       (0.0 means no info)
  1     90.0        1.62    29.42
  2    -90.0        1.62    29.42
  3    119.0        1.97    35.85
## Damp     Qmin=2.0     Qmax=32     startDampQ=32    QAveMin=0.6
##### prepgsas     prepOutput=1     numBanksMiss=0       fileExt=gsa
Bank#  mulData  mulBack
   1      1.0230      1.0000
   2      1.0300      1.0000
##### start data
#O0 rg_int sig_rg_int low_int sig_low_int rmax rhofit
#S 1 - PDF from PDFgetN
#P0   -4.09986    0.44295    0.11702    0.01370    1.50  0.0731
#L r G(r) dr dG(r)
  0.010     -0.017   0.0     0.0068
  0.020     -0.034   0.0     0.0068
  0.030     -0.051   0.0     0.0069
`;

describe("parsePdfData — PDFgetN (neutron) dialect", () => {
  const p = parsePdfData(PDFGETN, { filename: "LaMnO3_300K.gr" });

  it("reads neutron from the program and the instrument, with nothing assumed", () => {
    expect(p.scatteringType).toBe("neutron");
    expect(p.radiationAssumed).toBeUndefined();
    expect(p.qmax).toBe(32);
  });

  it("reads only the rows after `start data`, not the header's bank and multiplier tables", () => {
    expect(p.points.map((pt) => pt.r)).toEqual([0.01, 0.02, 0.03]);
    expect(p.points[0]).toEqual({ r: 0.01, gObs: -0.017, sigma: 0.0068 });
  });

  it("says when the radiation is a default, not the file's", () => {
    const bare = "#### start data\n0.01 0.5\n0.02 0.4\n0.03 0.3\n";
    expect(parsePdfData(bare, { filename: "x.gr" })).toMatchObject({ scatteringType: "xray", radiationAssumed: true });
    expect(parsePdfData(bare, { filename: "x.gr", scatteringType: "neutron" })).toMatchObject({ scatteringType: "neutron" });
    expect(parsePdfData(bare, { filename: "x.gr", scatteringType: "neutron" }).radiationAssumed).toBeUndefined();
    expect(parsePdfData(DIFFPY_XRAY, { filename: "x.gr" }).radiationAssumed).toBeUndefined();
  });
});

describe("parsePdfData — diffpy PDFgetX3 (X-ray) dialect", () => {
  const p = parsePdfData(DIFFPY_XRAY, { filename: "sample.gr" });

  it("detects X-ray from mode= and reads composition + Q metadata", () => {
    expect(p.scatteringType).toBe("xray");
    expect(p.composition).toMatch(/\S/);
    expect(p.qmax).toBe(27);
    expect(p.qmaxInst).toBeCloseTo(33.5, 4); // must NOT be swallowed by qmax
    expect(p.qmin).toBe(0.5);
    expect(p.rpoly).toBe(0.8);
    expect(p.rstep).toBe(0.01);
  });

  it("reads the two-column r/G table (no sigma), keeping the r=0 origin", () => {
    expect(p.points).toHaveLength(4);
    expect(p.points[0]).toEqual({ r: 0, gObs: 0 });
    expect(p.points[3]!.r).toBeCloseTo(0.03, 6);
    expect(p.points[3]!.gObs).toBeCloseTo(0.736, 5);
    expect(p.points[1]!.sigma).toBeUndefined();
  });
});

describe("parsePdfData — Mantid (neutron) dialect", () => {
  const p = parsePdfData(MANTID_NEUTRON, { filename: "PG3.gr" });

  it("detects neutron from the #Comment and reads Qmin/Qmax", () => {
    expect(p.scatteringType).toBe("neutron");
    expect(p.qmin).toBeCloseTo(0.85, 5);
    expect(p.qmax).toBeCloseTo(31.25, 4);
  });

  it("reads dG from an unlabelled four-column .gr", () => {
    // Mantid order is r, G(r), dr, dG(r). Only dG measures the error in G.
    const text = `1.1  2.5  0.011  0.21
1.2 -3.5  0.012  0.32
1.3  4.5  0.013  0.43`;
    expect(parsePdfData(text, { filename: "sample.gr" }).points).toEqual([
      { r: 1.1, gObs: 2.5, sigma: 0.21 },
      { r: 1.2, gObs: -3.5, sigma: 0.32 },
      { r: 1.3, gObs: 4.5, sigma: 0.43 },
    ]);
  });

  it("maps the 4-column #L header so sigma comes from dG(r), not dr", () => {
    expect(p.points).toHaveLength(3);
    expect(p.points[0]!.r).toBeCloseTo(0.015, 6);
    expect(p.points[0]!.gObs).toBeCloseTo(1012.5, 2);
    expect(p.points[0]!.sigma).toBeCloseTo(0.0315, 6); // dG col, not the dr=0 col
    expect(p.points[2]!.gObs).toBeLessThan(0); // signed ordinate preserved
  });
});

describe("looksLikePdf", () => {
  it("fires on .gr filenames and known header signatures", () => {
    expect(looksLikePdf("", "foo.gr")).toBe(true);
    expect(looksLikePdf(DIFFPY_XRAY, "x.dat")).toBe(true);
    expect(looksLikePdf(MANTID_NEUTRON, "x.dat")).toBe(true);
  });
  it("routes a Mantid `*_SQ.dat` (`# X Y E`) by name AND an S(Q) baseline — never by either alone", () => {
    const rows = Array.from({ length: 300 }, (_, i) => {
      const qq = 0.5 + 0.08 * i;
      return `${qq.toFixed(3)} ${(1 + Math.sin(2.6 * qq) / (2.6 * qq)).toFixed(6)} 0.004`;
    }).join("\n");
    const sq = `# X Y E\n${rows}\n`;
    expect(looksLikePdf(sq, "PG3_55526_SQ.dat")).toBe(true);
    expect(looksLikePdf(sq, "nomad_SofQ.txt")).toBe(true);
    expect(looksLikePdf(sq, "PG3_55526.dat")).toBe(false); // no S(Q) in the name
    // A powder pattern whose name happens to say "SQ": counts, not a baseline at 1.
    const powder = Array.from({ length: 300 }, (_, i) => `${(10 + 0.05 * i).toFixed(2)} ${(200 + 50 * Math.sin(i)).toFixed(1)} 14`).join("\n");
    expect(looksLikePdf(`# X Y E\n${powder}\n`, "LaB6_SQ.dat")).toBe(false);
    expect(looksLikePdf(sq, "SQUID_run.dat")).toBe(false); // "SQ" inside a word
  });
  it("does not fire on a plain 2θ powder pattern", () => {
    expect(looksLikePdf("10.0 1234\n10.1 1250\n", "scan.xy")).toBe(false);
  });
});

describe("classifyReducedKind", () => {
  it("extension wins", () => {
    expect(classifyReducedKind("", "x.sq")).toBe("sq");
    expect(classifyReducedKind("", "x.fq")).toBe("fq");
    expect(classifyReducedKind("", "x.gr")).toBe("gr");
  });
  it("header outputtype and #L labels", () => {
    expect(classifyReducedKind("outputtype = fq\n1 0.5", "x.dat")).toBe("fq");
    expect(classifyReducedKind("#L Q S(Q)\n1 1.02", "x.dat")).toBe("sq");
    expect(classifyReducedKind("#L r G(r)\n1 0.02", "x.dat")).toBe("gr");
  });
  it("a .fq whose tail sits FLAT at 1 is S(Q) (RMCProfile StoG writes S(Q) to .fq); a real or mis-normalized F(Q) stays fq", () => {
    const sRows = Array.from({ length: 400 }, (_, i) => [0.5 + 0.05 * i, 1 + 0.3 * Math.sin(2.5 * (0.5 + 0.05 * i)) / (0.5 + 0.05 * i)]);
    expect(classifyReducedKind("", "scale.fq", sRows)).toBe("sq");
    const fRows = sRows.map(([qq, ss]) => [qq!, qq! * (ss! - 1)]);
    expect(classifyReducedKind("", "scale.fq", fRows)).toBe("fq");
    // F(Q) of an S(Q) normalized 4 % high: Q·0.04 ramps from ≈0.6 to ≈0.8 across the tail.
    const ramp = sRows.map(([qq, ss]) => [qq!, qq! * (ss! + 0.04 - 1)]);
    expect(classifyReducedKind("", "scale.fq", ramp)).toBe("fq");
    expect(classifyReducedKind("", "x.fq")).toBe("fq"); // no rows: extension decides
  });
  it("baseline heuristic: y ≈ 1 at high Q reads as S(Q)", () => {
    const rows = Array.from({ length: 40 }, (_, i) => [i * 0.5, 1 + 0.02 * Math.sin(i)]);
    expect(classifyReducedKind("", "x.dat", rows)).toBe("sq");
    const grRows = Array.from({ length: 40 }, (_, i) => [i * 0.5, 0.4 * Math.sin(i)]);
    expect(classifyReducedKind("", "x.dat", grRows)).toBe("gr");
  });
});

describe("S(Q)/F(Q) auto-transform to G(r)", () => {
  // Truth: a band-limited G(r) from the forward model; F(Q) by the forward
  // sine transform; the parser must invert it back to the truth.
  const IDENTITY_OP = { rotation: IDENTITY3, translation: [0, 0, 0] as const, xyz: "x,y,z" };
  const CELL: UnitCell = { a: 4.0, b: 4.0, c: 4.0, alpha: 90, beta: 90, gamma: 90 };
  const QMAX = 20;

  function truthG(): { r: Float64Array; g: Float64Array } {
    const sites: AtomSite[] = [{ label: "Ni1", element: "Ni", position: [0, 0, 0], occupancy: 1, adp: { kind: "isotropic", bIso: 0.6 } }];
    const model: StructureModel = { id: "s", name: "s", cell: CELL, spaceGroup: { operations: [IDENTITY_OP] }, sites };
    const r = makeRGrid(0.01, 30, 0.01);
    const raw = computeGofR(CELL, expandStructureAtoms(model), r, {
      scatteringType: "neutron", scale: 1, qdamp: 0.06, qbroad: 0, delta1: 0, delta2: 0,
    });
    return { r, g: bandLimit(raw, r[0]!, 0.01, QMAX) };
  }

  function forwardF(r: Float64Array, g: Float64Array): { q: number[]; f: number[] } {
    const q = Array.from({ length: 1000 }, (_, i) => (i + 1) * 0.02); // to Q = 20
    const f = q.map((qi) => {
      let acc = 0;
      for (let j = 0; j < r.length; j++) acc += g[j]! * Math.sin(qi * r[j]!) * 0.01;
      return acc;
    });
    return { q, f };
  }

  const { r, g } = truthG();
  const { q, f } = forwardF(r, g);

  function agreement(parsed: { points: readonly { r: number; gObs: number }[] }): number {
    // Compare on the common lattice (both grids are 0.01-step, 0-aligned).
    let num = 0;
    let den = 0;
    const byR = new Map(parsed.points.map((p) => [Math.round(p.r * 100), p.gObs]));
    for (let j = 0; j < r.length; j++) {
      const gp = byR.get(Math.round(r[j]! * 100));
      if (gp === undefined) continue;
      num += (gp - g[j]!) ** 2;
      den += g[j]! ** 2;
    }
    return Math.sqrt(num / den);
  }

  it(".fq parses, transforms, and recovers the truth G(r)", () => {
    const text = `outputtype = fq\nmode = neutron\nqmax = ${QMAX}\n#### start data\n${q.map((qi, i) => `${qi.toFixed(3)} ${f[i]!.toPrecision(8)}`).join("\n")}\n`;
    const p = parsePdfData(text, { filename: "t.fq" });
    expect(p.sourceKind).toBe("fq");
    expect(p.qmax).toBe(QMAX);
    expect(p.points.length).toBeGreaterThan(1000);
    expect(agreement(p)).toBeLessThan(0.05);
  });

  it(".sq parses via S = 1 + F/Q and recovers the same G(r)", () => {
    const s = q.map((qi, i) => 1 + f[i]! / qi);
    const text = `mode = neutron\nqmax = ${QMAX}\n#### start data\n${q.map((qi, i) => `${qi.toFixed(3)} ${s[i]!.toPrecision(8)}`).join("\n")}\n`;
    const p = parsePdfData(text, { filename: "t.sq" });
    expect(p.sourceKind).toBe("sq");
    expect(agreement(p)).toBeLessThan(0.05);
  });

  it("a plain .gr is untouched (sourceKind gr, points verbatim)", () => {
    const text = `mode = neutron\n#### start data\n0.01 0.5\n0.02 0.4\n0.03 0.3\n`;
    const p = parsePdfData(text, { filename: "t.gr" });
    expect(p.sourceKind).toBe("gr");
    expect(p.points).toHaveLength(3);
    expect(p.points[0]).toEqual({ r: 0.01, gObs: 0.5 });
  });
});

describe("S(Q) with an error column — retained, transformed, σ propagated", () => {
  const Q = Array.from({ length: 900 }, (_, k) => 0.6 + 0.025 * k); // 0.6 … 23.075
  const S = Q.map((x) => 1 + (0.5 * Math.sin(2.7 * x)) / (2.7 * x) * Math.exp(-0.006 * x * x));
  const SIG = Q.map((x) => 0.003 + 0.0002 * x);
  const fmt = (cols: (number[] | readonly number[])[]): string =>
    Q.map((_, k) => cols.map((c) => c[k]!.toPrecision(12)).join(" ")).join("\n");

  it("Mantid `# X Y E`: keeps the whole file, transforms it, and puts the exactly-propagated σ_G on every point", () => {
    const p = parsePdfData(`# X Y E\n${fmt([Q, S, SIG])}\n`, { filename: "PG3_SQ.dat" });
    expect(p.sourceKind).toBe("sq");
    expect(p.reciprocal!.kind).toBe("sq");
    expect(p.reciprocal!.q).toHaveLength(Q.length);
    expect(p.reciprocal!.sigma).toHaveLength(Q.length);
    expect(p.transform).toEqual({ qmin: p.reciprocal!.q[0], qmax: p.reciprocal!.q[Q.length - 1], modification: "none", lowQ: "none" });
    const rq = p.reciprocal!.q;
    const expected = sineTransformSigma(sineTransformOperator(rq), sigmaFFromSigmaS(rq, p.reciprocal!.sigma!), p.points.map((pt) => pt.r));
    p.points.forEach((pt, i) => expect(pt.sigma).toBe(expected[i]));
    // Values are the same operator's: the error column changes nothing about G.
    const noSig = parsePdfData(`# X Y\n${fmt([Q, S])}\n`, { filename: "PG3_SQ.dat" });
    expect(noSig.points.map((pt) => pt.gObs)).toEqual(p.points.map((pt) => pt.gObs));
  });

  it("PDFgetN `#L Q S(Q) dQ dS(Q)`: σ comes from dS by label, not from the dQ column", () => {
    const dQ = Q.map(() => 0.0125);
    const p = parsePdfData(`#L Q S(Q) dQ dS(Q)\n${fmt([Q, S, dQ, SIG])}\n`, { filename: "x.sq" });
    expect(p.reciprocal!.sigma![10]).toBeCloseTo(SIG[10]!, 12);
    // Columns re-ordered: the label still finds them.
    const q2 = parsePdfData(`#L Q dS(Q) S(Q)\n${fmt([Q, SIG, S])}\n`, { filename: "x.sq" });
    expect(q2.reciprocal!.y[10]).toBeCloseTo(S[10]!, 12);
    expect(q2.reciprocal!.sigma![10]).toBeCloseTo(SIG[10]!, 12);
  });

  it("an all-zero error column means NO errors (Mantid writes one), not exact data", () => {
    const p = parsePdfData(`# X Y E\n${fmt([Q, S, Q.map(() => 0)])}\n`, { filename: "x.sq" });
    expect(p.reciprocal!.sigma).toBeUndefined();
    expect(p.points[100]!.sigma).toBeUndefined();
  });

  it("unsorted rows with a duplicate Q are sorted and de-duplicated before the transform", () => {
    const rows = fmt([Q, S, SIG]).split("\n");
    const shuffled = [rows[5]!, ...rows.slice(0, 5), ...rows.slice(6), rows[7]!].join("\n");
    const a = parsePdfData(`# X Y E\n${shuffled}\n`, { filename: "x.sq" });
    const b = parsePdfData(`# X Y E\n${rows.join("\n")}\n`, { filename: "x.sq" });
    expect(a.reciprocal!.q).toEqual(b.reciprocal!.q);
    expect(a.points).toEqual(b.points);
  });

  it("a header window holding < 2 nodes falls back to the data's own extent instead of failing", () => {
    const p = parsePdfData(`qmin = 40\nqmax = 45\n#### start data\n${fmt([Q, S])}\n`, { filename: "x.sq" });
    expect(p.transform!.qmin).toBe(p.reciprocal!.q[0]);
    const direct = sineTransform(sineTransformOperator(p.reciprocal!.q), fOfQFromSOfQ(p.reciprocal!.q, p.reciprocal!.y), defaultTransformGrid()).g;
    expect(p.points.map((pt) => pt.gObs)).toEqual(Array.from(direct));
  });
});

const XPDF_RT = LOCAL_DATA.xrayPdfRoomT;
const POWGEN = LOCAL_DATA.hexPdfCopy;
/** The two G(r) headers' values (data/local-references.json). */
const XPDF_RT_REF = LOCAL_REFERENCES?.xrayPdf?.roomT;
const POWGEN_REF = LOCAL_REFERENCES?.hexPdf;

describe.skipIf(!dataExists(XPDF_RT) || !XPDF_RT_REF)("real NSLS-II 28-ID synchrotron X-ray PDF (the local X-ray PDF dataset)", () => {
  // Read lazily inside the test: a skipped suite still executes this callback
  // at collection time, so a top-level readData would fail on machines/CI
  // without the git-ignored data/ folder (and break the deploy's test gate).
  it("parses composition, Q-range and a full G(r) with negative lobes", () => {
    const p = parsePdfData(readData(XPDF_RT), { filename: "local_28ID.gr" });
    expect(p.scatteringType).toBe("xray");
    expect(p.composition).toMatch(/\S/);
    expect(p.qmax).toBe(XPDF_RT_REF!.qmax);
    expect(p.qmaxInst).toBeCloseTo(XPDF_RT_REF!.qmaxInst, 3);
    expect(p.points.length).toBeGreaterThan(5000);
    expect(p.points[0]).toEqual({ r: 0, gObs: 0 });
    // r strictly increasing on the reduced grid
    expect(p.points[10]!.r).toBeGreaterThan(p.points[9]!.r);
    expect(p.points.some((pt) => pt.gObs < 0)).toBe(true);
  });
});

describe.skipIf(!dataExists(POWGEN) || !POWGEN_REF)("real POWGEN neutron PDF (the local hexagonal dataset)", () => {
  it("detects neutron, reads Qmax and carries per-point sigma", () => {
    const p = parsePdfData(readData(POWGEN), { filename: "local_PG3.gr" });
    expect(p.scatteringType).toBe("neutron");
    expect(p.qmax).toBeCloseTo(POWGEN_REF!.qmax, 3);
    expect(p.points.length).toBeGreaterThan(1000);
    expect(p.points[0]!.r).toBeCloseTo(POWGEN_REF!.r0, 6);
    expect(p.points.every((pt) => typeof pt.sigma === "number")).toBe(true);
  });
});
