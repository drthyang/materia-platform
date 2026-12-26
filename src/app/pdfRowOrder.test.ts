import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { classifyReducedKind, looksLikePdf, parsePdfData, readPdfData } from "@/parsers/pdfData";
import { fgrToPattern, parseFgr } from "@/parsers/fgrData";
import { ComputeClient } from "@/workers/computeClient";
import { GATA4SE8_GR } from "@/examples/gata4se8PdfData";
import { gata4se8PdfExample } from "@/examples/gata4se8Pdf";
import { pdfFit, pdfPage } from "@/app/pdfPage";

/**
 * A G(r) file whose rows run from high r to low r was read in that order, and
 * every place that takes the first point as the lowest r and the last as the
 * highest was wrong: the page opened on a window of one point. The reader
 * puts the rows in rising r.
 */

/** The file with the rows below `start data` in another order. */
function reordered(text: string, order: (rows: string[]) => string[]): string {
  const lines = text.split("\n");
  const from = lines.findIndex((l) => /^#+\s*start data/.test(l)) + 1;
  const isRow = (l: string): boolean => /^\s*[-\d.]/.test(l);
  const head = [...lines.slice(0, from), ...lines.slice(from).filter((l) => l.trim() !== "" && !isRow(l))];
  return [...head, ...order(lines.slice(from).filter(isRow)), ""].join("\n");
}
const falling = (rows: string[]): string[] => [...rows].reverse();
/** Each row moved by a step that shares no factor with the row count: no row keeps its neighbours. */
function shuffled(rows: string[]): string[] {
  const n = rows.length;
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  let step = Math.floor(n * 0.382) + 1;
  while (gcd(step, n) !== 1) step++;
  return rows.map((_, i) => rows[(i * step + 3) % n]!);
}

/** The demo's PDFgetX3 G(r) up to 6 Å. */
const DEMO_6A = reordered(GATA4SE8_GR, (rows) => rows.filter((l) => Number(l.trim().split(/\s+/)[0]) <= 6));

/** No r step in the header, and an error of its own on every row. */
const WITH_SIGMA = `#Comment: neutron, Qmin=0.85, Qmax=31.25
##### start data
#S 1 - PDF from Mantid 6.10.0.1
#L r G(r) dr dG(r)
${Array.from({ length: 100 }, (_, i) => `  ${(0.05 + 0.1 * i).toFixed(2)}  ${(Math.sin(i) * 3).toFixed(6)}  0  ${(0.01 + i / 1000).toFixed(4)}`).join("\n")}
`;

const FGR = `##### PDFgui fit
stype=N  neutron scattering
qmax=25.00
##### start data
#L r(A) G(r) d_r d_Gr Gdiff
1.0 0.5 0.0 -0.25 -0.25
1.1 1.0 0.0 0.5 0.5
1.2 -2.0 0.0 0.75 0.75
1.3 0.0 0.0 -1.0 -1.0
`;

describe("the row order of a G(r) file", () => {
  it.each([["falling", falling], ["shuffled", shuffled]] as const)("%s rows give the pattern of the rising file", (_, order) => {
    for (const text of [DEMO_6A, WITH_SIGMA]) {
      const rising = parsePdfData(text, { filename: "a.gr" });
      const other = reordered(text, order);
      expect(other).not.toBe(text);
      // The whole pattern: r step, and each row's own G and sigma.
      expect(parsePdfData(other, { filename: "a.gr" })).toEqual(rising);
    }
    expect(parsePdfData(reordered(WITH_SIGMA, order), { filename: "a.gr" }).points[10]).toEqual({ r: 1.05, gObs: Number((Math.sin(10) * 3).toFixed(6)), sigma: 0.02 });
  });

  it.each([["falling", falling], ["shuffled", shuffled]] as const)("%s rows of a PDFgui fit export give the rising file's two curves", (_, order) => {
    for (const signal of ["observed", "difference"] as const) {
      const read = (text: string) => fgrToPattern(parseFgr(text), { filename: "a.fgr", signal });
      expect(read(reordered(FGR, order))).toEqual(read(FGR));
    }
  });

  it("rows with equal r all stay, in the file's order", () => {
    const p = parsePdfData("#### start data\n#L r G(r)\n3 30\n2 21\n2 20\n2 22\n1 10\n", { filename: "a.gr" });
    expect(p.points).toEqual([{ r: 1, gObs: 10 }, { r: 2, gObs: 21 }, { r: 2, gObs: 20 }, { r: 2, gObs: 22 }, { r: 3, gObs: 30 }]);
  });

  it("the rows left out are named in the file's order", () => {
    const { leftOut } = readPdfData("#### start data\n#L r G(r)\n4 40\n3 --\n2 20\n1 --\n0 0\n", { filename: "a.gr" });
    expect(leftOut.map((l) => l.line)).toEqual([4, 6]);
  });

  it("the page opens the falling file on the rising file's window and fits the same points, bit for bit", async () => {
    const { structure } = gata4se8PdfExample();
    const open = (text: string) => pdfPage(structure, readPdfData(text, { id: "demo-pdf", filename: "a.gr" }).pattern);
    const inWindow = (m: ReturnType<typeof open>) => m.pattern.points.filter((p) => p.r >= m.fitRange.min && p.r <= m.fitRange.max).length;
    const rising = open(DEMO_6A);
    const fell = open(reordered(DEMO_6A, falling));
    expect(inWindow(rising)).toBe(512); // 0.8889 Å (the file's rpoly) to 6 Å in 0.01 Å
    expect(inWindow(fell)).toBe(512);
    expect(fell.defaultRange).toEqual(rising.defaultRange);
    const a = await pdfFit(new ComputeClient(), rising);
    const b = await pdfFit(new ComputeClient(), fell);
    expect(a.result.history.length).toBeGreaterThan(1);
    expect(b.values).toEqual(a.values);
    expect(b.result).toEqual(a.result);
  }, 120_000);
});

describe("the row order of an S(Q) file", () => {
  // S(Q) settles at 1 at high Q: the tail that says which function a file holds is its high-Q end.
  const rows = Array.from({ length: 400 }, (_, i) => {
    const q = 0.5 + 0.05 * i;
    return `${q.toFixed(3)} ${(1 + 2 * Math.exp(-q / 2) * Math.sin(2.5 * q) - 0.9 * Math.exp(-q)).toFixed(8)}`;
  });
  const text = (order: (r: string[]) => string[]): string => `# X Y\n${order(rows).join("\n")}\n`;

  it.each([["falling", falling], ["shuffled", shuffled]] as const)("%s rows are taken for the function the rising file holds", (_, order) => {
    // StoG writes S(Q) to `.fq`; Mantid writes it to a `.dat` named for it.
    for (const filename of ["stog.fq", "PG3_1_SQ.dat"]) {
      expect(looksLikePdf(text(order), filename), filename).toBe(true);
      expect(parsePdfData(text(order), { filename }), filename).toEqual(parsePdfData(text((r) => r), { filename }));
    }
    expect(parsePdfData(text(order), { filename: "stog.fq" }).sourceKind).toBe("sq");
    expect(classifyReducedKind(text((r) => r), "stog.fq", rows.map((l) => l.split(" ").map(Number)))).toBe("sq");
  });
});

describe("the PDF files in the repository", () => {
  const twin = "src/core/workflow/fixtures/xi-benchmark-twin/";
  const xi = "src/core/workflow/fixtures/xi-benchmark/";
  const files = [
    "examples/mcp/gata4se8_299k.gr",
    ...["ell10_clean", "limit_average", "limit_local"].map((f) => `${twin}${f}.gr`),
    ...["limit_average", "limit_local", "xi10_clean"].map((f) => `${xi}${f}.gr`),
  ];
  it.each([...files, "the demo"])("%s: every row gives its point, in the file's order", (file) => {
    const text = file === "the demo" ? GATA4SE8_GR : readFileSync(file, "utf8");
    const lines = text.split("\n");
    const written = lines
      .slice(lines.findIndex((l) => /^#+\s*start data/.test(l)) + 1)
      .filter((l) => /^\s*[-\d.]/.test(l))
      .map((l) => l.trim().split(/\s+/).map(Number));
    const points = parsePdfData(text, { filename: "a.gr" }).points;
    expect(points.length).toBeGreaterThan(1000);
    expect(points.map((p) => [p.r, p.gObs])).toEqual(written.map((w) => [w[0], w[1]]));
  });
});
