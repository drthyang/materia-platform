import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PowderXUnit } from "@/core/diffraction/types";
import { detectDataFormat } from "@/parsers/detectFormat";
import { parseFgr } from "@/parsers/fgrData";
import { parseGsasCsvPattern } from "@/parsers/gsasPattern";
import { parseHklRows } from "@/parsers/hkl";
import { leftOutNote, leftOutText, numberedLines, readNumberTable } from "@/parsers/numberTable";
import { readPdfData } from "@/parsers/pdfData";
import { readPowderData } from "@/parsers/powderData";
import { loadReflectionDataset } from "@/app/loadData";
import { exampleStructure } from "@/examples/mn3ga";
import { mulberry32 } from "@/core/refinement/multiStart";
import { parse_pdf_data, parse_powder_data, parse_single_crystal_data } from "@/mcp/tools";

/**
 * Columns of numbers read as they are written. The known answers are the
 * numbers typed in each text. A comma was a separator beside spaces, so
 * "10,02 1234 35" was x = 10, y = 2, σ = 1234, and an empty field was skipped.
 */

const read = (text: string, xUnit: PowderXUnit = "twoTheta") =>
  readPowderData(text, { id: "p", name: "p", xUnit, radiation: xUnit === "tof" ? { kind: "neutron-tof" } : { kind: "xray", wavelength: 1.54 } });
const rows = (text: string): (number | undefined)[][] => read(text).pattern.points.map((p) => (p.sigma === undefined ? [p.x, p.yObs] : [p.x, p.yObs, p.sigma]));
const lost = (text: string): number[] => read(text).leftOut.map((r) => r.line);
const TRUE_ROWS = [[10.02, 1234.5, 35.1], [10.04, 1300, 36.1], [10.06, 1250.25, 35.4]];

describe("the separator and the decimal comma", () => {
  it.each([
    ["spaces", "10.02 1234.5 35.1\n10.04  1300 36.1\n  10.06 1250.25   35.4"],
    ["tabs", "10.02\t1234.5\t35.1\n10.04\t1300\t36.1\n10.06\t1250.25\t35.4"],
    ["commas", "10.02,1234.5,35.1\n10.04,1300,36.1\n10.06,1250.25,35.4"],
    ["commas and spaces", "10.02, 1234.5, 35.1\n10.04, 1300, 36.1\n10.06, 1250.25, 35.4"],
    ["semicolons", "10.02;1234.5;35.1\n10.04;1300;36.1\n10.06; 1250.25; 35.4"],
    ["decimal commas and spaces", "10,02 1234,5 35,1\n10,04 1300,0 36,1\n10,06 1250,25 35,4"],
    ["decimal commas and tabs", "10,02\t1234,5\t35,1\n10,04\t1300,0\t36,1\n10,06\t1250,25\t35,4"],
    ["decimal commas and semicolons", "10,02;1234,5;35,1\n10,04;1300,0;36,1\n10,06;1250,25;35,4"],
    ["decimal commas, exponents, Windows line ends", "10,02 1,2345E+03 35,1\r\n10,04 1,3e3 36,1\r\n10,06 1250,25 35,4\r\n"],
    ["a comma that closes each line", "10.02,1234.5,35.1,\n10.04,1300,36.1,\n10.06,1250.25,35.4,"],
  ])("%s", (_name, text) => {
    expect(rows(text)).toEqual(TRUE_ROWS);
    expect(lost(text)).toEqual([]);
  });

  it("a comma that closes each line of two columns gives no σ, not σ = 0", () => {
    expect(rows("10.02,1234,\n10.04,1300,\n10.06,1250,")).toEqual([[10.02, 1234], [10.04, 1300], [10.06, 1250]]);
  });

  it.each([[";"], ["\t"]])("whole counts beside a decimal comma, separated by “%s”", (s) => {
    const text = ["10,02 1234 35", "10,04 0 1", "10,06 950 31"].join("\n").replaceAll(" ", s);
    expect(rows(text)).toEqual([[10.02, 1234, 35], [10.04, 0, 1], [10.06, 950, 31]]);
    expect(lost(text)).toEqual([]);
  });

  it("whole numbers separated by commas are columns", () => {
    expect(rows("10,1234,35\n11,1300,36\n12,0,1")).toEqual([[10, 1234, 35], [11, 1300, 36], [12, 0, 1]]);
  });
});

describe("a file that can be read two ways is refused, with the line", () => {
  it.each([
    ["decimal commas in one column only, spaces", "10,02 1234 35\n10,04 1300 36", /^Line 1 \(“10,02 1234 35”\): “1234” has no comma/],
    ["one number in the file without a comma", "10,02 1234,5\n10,04 1300\n10,06 1250,2", /^Line 2 .*“1300” has no comma/],
    ["thousands separators beside decimal points", "10.02 950 31\n10.04 1,234 35\n10.06 1,300 36", /^Line 1 .*decimal points and commas/],
    ["thousands separators and whole numbers, semicolons", "10;1,234;35\n11;950;31\n12;1,300;36", /^Line 1 .*three digits after it/],
    ["thousands separators alone", "10,020 1,234\n10,040 1,300\n10,060 1,250", /^Line 1 .*three digits after it/],
    ["two commas in a number", "10,5 1,234,567 3,2\n10,6 1,300,000 3,2", /^Line 1 .*“1,234,567” has more than one comma/],
    ["thousands separators in a CSV file", "10.02,950,31\n10.04,1,234,35\n10.06,1,300,36\n10.08,900,30\n10.10,910,30", /^Line 2 .*has 4 columns where most lines have 3/],
    ["a space as thousands separator", "10.02 950 31\n10.04 1 234 35\n10.06 1 300 36\n10.08 900 30\n10.10 910 30", /^Line 2 .*has 4 columns where most lines have 3/],
    ["decimal commas and commas between the columns", "10,02,1234,5\n10,04,1300,1", /^Line 1 .*“10,02” looks like one number/],
    ["thousands separators alone in a CSV file", "4,000.00,120,11\n4,000.50,121,11", /^Line 1 .*“4,000.00” looks like one number/],
["two columns of whole numbers that can be one of decimal commas", "1,234\n2,345\n3,456", /^Line 1 \(“1,234”\): “1,234” can be one number with a decimal comma or two columns/],
    ["the same with decimals of different length", "10,5\n11,25\n12,375", /^Line 1 \(“10,5”\): “10,5” can be one number with a decimal comma or two columns/],
    ["commas inside numbers that group three digits, and commas with a space between the columns", "9.50, 21,812.225, 164.93\n10.50, 22,812.225, 165.93", /^Line 1 .*some have none/],
    ["a first column cut from thousands", "4,250.10,30\n4,251.10,31\n4,252.10,32", /^Line 2 .*first column repeats “4”/],
    ["a comma beside decimal points that groups no three digits, tabs", "10.02\t950\t31\n10.04\t1,5\t35", /^Line 2 .*“1,5” is not a thousands separator either/],
    ["commas and spaces between the numbers", "10.02, 1234 35\n10.04, 1300 36", /^Line 1 .*commas and spaces both stand between/],
    ["commas with and without a space", "9,50, 535,2\n10,50, 558,5", /^Line 1 .*some have none/],
    ["the same with no zero to show it", "10,2,1234\n10,4,1300\n10,6,1250\n10,8,1251", /^Line 2 .*first column repeats “10”/],
    ["a single column of decimal commas", "10,02\n10,04\n10,06", /^Line 1 .*“10,02” looks like one number/],
    ["commas in some lines, spaces in others", "10.02,1234,35\n10.04 1300 36\n10.06,1250,35", /^Line 1 .*spaces separate those of line 2/],
    ["the line is the file's, comments and header counted", "# made up\n2theta I\n\n10,02 1234,5\n10,04 1300", /^Line 5 /],
  ])("%s", (_name, text, message) => {
    expect(() => read(text)).toThrow(message);
    expect(() => parse_powder_data({ text, filename: "a.xy" })).toThrow(message);
  });
});

describe("a row without a number it needs is left out and counted", () => {
  const good = "10.00,1200,34\n10.02,1210,35\n";
  it("an empty intensity is not the σ after it", () => {
    expect(rows(`${good}10.04,,35\n10.06,1250,35`)).toEqual([[10, 1200, 34], [10.02, 1210, 35], [10.06, 1250, 35]]);
    expect(lost(`${good}10.04,,35\n10.06,1250,35`)).toEqual([3]);
    expect(lost("10.00\t1200\t34\n10.02\t\t35\n10.04\t1250\t35")).toEqual([2]);
    expect(lost("10.00;1200;34\n10.02;;35\n10.04;1250;35")).toEqual([2]);
  });

  it("an empty x, an unreadable number, a short row, a row that starts with a word", () => {
    expect(lost(`${good},1230,35\n10.06,12x4,35\n10.08,1250,35`)).toEqual([3, 4]);
    expect(lost("10 1200 34\n11 1210 35\n12        35\n13 1250 35")).toEqual([3]);
    expect(lost("10 1200 34\n11 1210 35\n*** 1220 35\n13 nan 35\n14 1250 35")).toEqual([3, 4]);
    expect(rows("10 1200 34\n11 1210 35\n12        35\n13 1250 35")).toHaveLength(3);
  });

  it("where the file gives errors, a row without one; where it gives none, no row", () => {
    expect(lost(`${good}10.04,1250,\n10.06,1260,36`)).toEqual([3]);
    expect(lost("10 1200\n11 1210\n12 1220")).toEqual([]);
  });

  it("a column that is empty in every row is layout: tabs before each line, or that line up the columns", () => {
    for (const text of ["\t10.00\t1234\t35\n\t10.02\t1235\t36\n\t10.04\t1236\t37", "\t10.00 1234 35\n\t10.02 1235 36\n\t10.04 1236 37", "10.00\t\t1234\t35\n10.02\t\t1235\t36\n10.04\t\t1236\t37", ";10,00;1234;35;\n;10,02;1235;36;\n;10,04;1236;37;"]) {
      expect(rows(text), text).toEqual([[10, 1234, 35], [10.02, 1235, 36], [10.04, 1236, 37]]);
      expect(lost(text), text).toEqual([]);
    }
    expect(readPdfData("\t1.0\t0.5\n\t1.1\t0.4\n\t1.2\t0.3", { filename: "a.gr" }).pattern.points.map((p) => [p.r, p.gObs])).toEqual([[1, 0.5], [1.1, 0.4], [1.2, 0.3]]);
    expect(parseHklRows("\t1\t0\t0\t100\t5\n\t2\t0\t0\t90\t5").reflections.map((q) => [q.h, q.iObs, q.sigma])).toEqual([[1, 100, 5], [2, 90, 5]]);
    expect(() => read("10.02\t\t\n10.04\t\t")).toThrow("Line 1 (“10.02”): without the columns that are empty in every line the file has 1 column of numbers, and 2 are needed.");
    expect(() => parseHklRows("1\t0\t0\t\n2\t0\t0\t")).toThrow(/has 3 columns of numbers, and 4 are needed/);
  });

  it("an empty field in some rows is a missing value, among rows separated by spaces too", () => {
    const after = "\n50.04 120\n50.06 121\n50.08 122";
    expect(rows(`50.02\t\t35${after}`)).toEqual([[50.04, 120], [50.06, 121], [50.08, 122]]);
    expect(lost(`50.02\t\t35${after}`)).toEqual([1]);
    expect(lost("\t120\t35\n50.04 120 35\n50.06 121 35")).toEqual([1]);
    expect(lost("10.02\t\t1234\n10.0400\t1300\n10.0600\t1250")).toEqual([1]);
    expect(parse_powder_data({ text: `50.02\t\t35${after}`, filename: "a.xy" }).summary).toMatchObject({ points: 3, rowsLeftOut: { count: 1, lines: [1] } });
    expect(parse_pdf_data({ text: "1.0\t\t0.35\n1.1 0.4\n1.2 0.3\n1.3 0.2", filename: "a.gr" }).summary).toMatchObject({ points: 3, rowsLeftOut: { count: 1, lines: [1] } });
    expect(parse_single_crystal_data({ text: "1\t0\t0\t\t5\n2 0 0 90\n3 0 0 80\n4 0 0 70" })).toMatchObject({ kept: 3, dropped: 1, problems: [{ line: 1 }] });
    // A separator that closes only some lines is no field.
    expect(lost("10.02\t1234\t35\t\n10.04\t1300\t36\n10.06\t1250\t35")).toEqual([]);
  });

  it("a footer is not a lost row; a damaged last row, and words between the rows, are", () => {
    const data = "10 1200 34\n11 1210 35\n12 1220 35\n";
    expect(lost(`${data}END\nTotal counts 12345\nend-of-scan`)).toEqual([]);
    expect(lost(`${data}*** 1230 35`)).toEqual([4]);
    expect(lost(`${data}x3 1230 35`)).toEqual([4]);
    expect(lost(`${data}shutter closed\n14 1240 35\nEND`)).toEqual([4]);
  });

  it("header lines and comments are not rows", () => {
    const text = "XYDATA\n2theta Yobs esd\n# a comment, with 1,5\n! another\n10.0 1200 34 # remark, 2\n10.1 1210 35\n10.2 1220 35 good\n";
    expect(rows(text)).toEqual([[10, 1200, 34], [10.1, 1210, 35], [10.2, 1220, 35]]);
    expect(lost(text)).toEqual([]);
  });

  it("time of flight: the bins beside a row without an intensity keep their centres", () => {
    // Edges 1000, 1010, … 1040: centres 1005, 1015, 1025, 1035.
    const r = read("1000 5 2\n1010 6 2\n1020 x7 2\n1030 8 2\n1040 9 2", "tof");
    expect(r.pattern.points.map((p) => p.x)).toEqual([1005, 1015, 1035]);
    expect(r.leftOut.map((l) => l.line)).toEqual([3]);
    // A short row's x is not known to be one: the row and the bin before it are lost.
    expect(read("1000 5 2\n1010 6 2\n1020 7\n1030 8 2\n1040 9 2\n1050 9 2", "tof").leftOut.map((l) => l.line)).toEqual([2, 3]);
    // Without the row's own x the bin before it has no upper edge.
    const s = read("1000 5 2\n1010 6 2\n10x0 7 2\n1030 8 2\n1040 9 2", "tof");
    expect(s.pattern.points.map((p) => p.x)).toEqual([1005, 1035]);
    expect(s.leftOut.map((l) => l.line)).toEqual([2, 3]);
  });
});

describe("files whose commas are clear are read", () => {
  it.each([
    // docs/LIMITATIONS.md allows grouped thousands with semicolons and decimal points. 1,234.5 = 1000 + 234.5.
    ["two columns with thousands separators", "2.5;1,234.5\n3.5;960.5\n4.5;6,789.5", [[2.5, 1234.5], [3.5, 960.5], [4.5, 6789.5]]],
    ["tabs, a number with a leading zero", "10\t001\t2\n11\t002\t3\n12\t003\t4", [[10, 1, 2], [11, 2, 3], [12, 3, 4]]],
    ["spaces, a first column that repeats", "10 100 2\n10 110 3\n10 120 4", [[10, 100, 2], [10, 110, 3], [10, 120, 4]]],
    ["a comma with and without a space from line to line, decimal points", "10.02, 1234, 35\n10.04,1300,36\n10.06, 1250, 35", [[10.02, 1234, 35], [10.04, 1300, 36], [10.06, 1250, 35]]],
    ["thousands separators beside decimal points, tabs", "10.02\t1,234.0\t35\n10.04\t950.0\t31\n10.06\t1,300\t36", [[10.02, 1234, 35], [10.04, 950, 31], [10.06, 1300, 36]]],
    ["thousands separators beside decimal points, semicolons", "10.02;1,234.5;35\n10.04;12,345,678;31\n10.06;950;36", [[10.02, 1234.5, 35], [10.04, 12345678, 31], [10.06, 950, 36]]],
    ["a remark with a comma after the numbers", "10.08 1269 37\n10.10 1269 37 peak, strong\n10.12 1270 36", [[10.08, 1269, 37], [10.1, 1269, 37], [10.12, 1270, 36]]],
    ["spaces after some commas of a line, decimal points", "10.02, 120,3\n10.04,130,4\n10.06, 140,5", [[10.02, 120, 3], [10.04, 130, 4], [10.06, 140, 5]]],
    ["a first column that repeats, decimal points", "10.02,100,2\n10.02,110,3\n10.02,120,4", [[10.02, 100, 2], [10.02, 110, 3], [10.02, 120, 4]]],
    ["two columns of whole numbers, a space after the comma", "1, 234\n2, 345\n3, 456", [[1, 234], [2, 345], [3, 456]]],
  ])("%s", (_name, text, expected) => {
    expect(rows(text)).toEqual(expected);
    expect(lost(text)).toEqual([]);
  });
});

describe("the other readers of columns", () => {
  it("an h k l list ends at 0 0 0 with no intensity and no σ above 0, whatever the decimal mark", () => {
    const around = (zero: string, separator: string) => parseHklRows(["1 0 0 100,5 5,2".replaceAll(" ", separator), zero, "2 0 0 90,5 5,1".replaceAll(" ", separator)].join("\n"));
    for (const [zero, separator] of [["0;0;0;0,000;0,50", ";"], ["0 0 0 0,0 0,3", " "], ["0\t0\t0\t0,0\t0,3", "\t"]] as const) {
      const p = around(zero, separator);
      expect(p.reflections.map((q) => [q.h, q.iObs]), zero).toEqual([[1, 100.5], [0, 0], [2, 90.5]]);
      expect(p.leftOut).toEqual([]);
    }
    for (const [zero, separator] of [["0;0;0;0,000;0,00", ";"], ["0 0 0 0 0", " "], ["0 0 0 0,0", " "]] as const) expect(around(zero, separator).reflections.map((q) => q.h), zero).toEqual([1]);
    expect(parseHklRows("1,0,0,100,5\n0,0,0,0,0\n2,0,0,90,5").reflections).toHaveLength(1);
    expect(parseHklRows("1,0,0,100,5\n0,0,0,0,0.5\n2,0,0,90,5").reflections).toHaveLength(3);
  });

  it("a reduced PDF and a PDFgui fit count a row whose r is empty", () => {
    for (const text of ["1.0,0.5,0.01\n,0.300,0.01\n1.2,0.3,0.01\n1.3,0.2,0.01", "1,0;0,5;0,01\n;0,300;0,01\n1,2;0,3;0,01\n1,3;0,2;0,01"]) {
      const { summary } = parse_pdf_data({ text, filename: "a.gr" });
      expect(summary).toMatchObject({ points: 3, rowsLeftOut: { count: 1, lines: [2] } });
    }
    expect(readPdfData("1.0 0.5\n1.1 0.4\n1.2 0.3\nEND\n", { filename: "a.gr" }).leftOut).toEqual([]);
    const f = parseFgr("#L r(A) G(r) d_r d_Gr Gdiff\n1.0,0.5,0,0,0.1\n,0.4,0,0,0.1\n1.2,0.3,0,0,0.1\n");
    expect([f.r, f.leftOut.map((q) => q.line)]).toEqual([[1, 1.2], [3]]);
  });

  it("a PDFgui fit never fills a declared residual with 0", () => {
    const fgr = (body: string) => parse_pdf_data({ text: `##### PDFgui fit\n#L r(A) G(r) d_r d_Gr Gdiff\n${body}`, filename: "a.fgr" });
    expect(() => fgr("1.0,0.5,0,0,\n1.1,0.4,0,0,\n1.2,0.3,0,0,\n1.3,0.2,0,0,")).toThrow("fewer than 3 usable G(r) rows, 4 rows left out (lines 3, 4, 5, …: a field empty, missing or not a number)");
    expect(() => fgr("1.0 0.5 0 0\n1.1 0.4 0 0\n1.2 0.3 0 0")).toThrow(/3 rows left out/);
    expect(fgr("1.0,0.5,0,0,\n1.1,0.4,0,0,0.1\n1.2,0.3,0,0,0.1\n1.3,0.2,0,0,0.1").summary).toMatchObject({ points: 3, rowsLeftOut: { count: 1, lines: [3] } });
    // An empty column the labels count keeps the ones after it in place.
    expect(fgr("1.0,0.5,,0,0.1\n1.1,0.4,,0,0.1\n1.2,0.3,,0,0.1").pattern.points.map((q) => q.gObs)).toEqual([0.6, 0.5, 0.4]);
  });

  it("a GSAS-II CSV pattern: a footer and comments are no lost rows", () => {
    const text = '"masked X","X","obs","calc","bkg","diff"\n--,99,11,12,1,1\n# paused\n--,100,10,12,1,1\n--,101,11,12,1,1\nEND\n# end of scan\n';
    expect(parseGsasCsvPattern(text, "i", "n").leftOut).toEqual([]);
    expect(parseGsasCsvPattern(text.replace("# paused", "shutter closed"), "i", "n").leftOut.map((q) => q.line)).toEqual([3]);
  });

  it("a GSAS-II CSV row with no calc is left out, not calculated as 0; a column with no number at all is not asked for", () => {
    const csv = (calc: readonly string[]) => parseGsasCsvPattern(`"masked X","X","obs","calc","bkg","diff"\n${calc.map((c, i) => `--,${100 + i},10,${c},1,1`).join("\n")}`, "i", "n");
    const one = csv(["12", "", "13", "14"]);
    expect([one.calc, one.pattern.points.map((q) => q.x), one.leftOut.map((q) => q.line)]).toEqual([[12, 13, 14], [100, 102, 103], [3]]);
    const none = csv(["", "", "", ""]);
    expect([none.calc, none.leftOut]).toEqual([[0, 0, 0, 0], []]);
  });

  it("a reduced PDF: decimal commas, an empty G(r), and a file that can be read two ways", () => {
    const gr = (t: string) => readPdfData(t, { filename: "x.gr" });
    expect(gr("1,00 0,5\n1,01 -0,6\n1,02 0,7").pattern.points).toEqual([{ r: 1, gObs: 0.5 }, { r: 1.01, gObs: -0.6 }, { r: 1.02, gObs: 0.7 }]);
    const gap = gr("1.00,,0.1\n1.01,0.6,0.1\n1.02,0.7,0.1");
    expect(gap.pattern.points.map((p) => p.gObs)).toEqual([0.6, 0.7]);
    expect(gap.leftOut.map((r) => r.line)).toEqual([1]);
    expect(() => gr("1,00 0,5\n1,01 1\n1,02 0,7")).toThrow(/^Line 2 /);
  });

  it("a PDFgui fit export lists its unreadable rows", () => {
    const f = parseFgr("##### PDFgui fit\n#L r(A) G(r) d_r d_Gr Gdiff\n1.0 0.5 0 0 0.1\n1.1 0.4 0 0 x\n1.2 0.3 0 0 0.1\n");
    expect(f.gObs).toEqual([0.6, 0.4]);
    expect(f.leftOut.map((r) => r.line)).toEqual([4]);
  });

  it("an h k l list: decimal commas after the whole indices, commas as separators, a σ that cannot be read", () => {
    expect(parseHklRows("1 0 0 100,5 5,2\n2 0 0 90,5 5,1").reflections).toEqual([{ h: 1, k: 0, l: 0, iObs: 100.5, sigma: 5.2 }, { h: 2, k: 0, l: 0, iObs: 90.5, sigma: 5.1 }]);
    expect(parseHklRows("1,0,0,100,5\n1,1,0,90,5\n1,2,0,80,4").reflections.map((r) => [r.k, r.iObs, r.sigma])).toEqual([[0, 100, 5], [1, 90, 5], [2, 80, 4]]);
    // σ was dropped and the reflection fitted with unit weight.
    expect(() => parseHklRows("1 0 0 100 5,2\n2 0 0 90,5 5,1")).toThrow(/^Line 1 .*“100” has no comma/);
    expect(parseHklRows("1 0 0 100 5\n2 0 0 90 x5\n3 0 0 80 4")).toMatchObject({ leftOut: [{ line: 2 }], reflections: [{ h: 1 }, { h: 3 }] });
  });

  it("a GSAS-II CSV pattern: an empty obs is no zero", () => {
    const p = parseGsasCsvPattern('"masked X","X","obs","calc","bkg","diff"\n--,3390,,45,5,1\n--,3393,50,49,5,1\n--,3396,53,52,5,1\n--,3399,54,52,5,1', "i", "n");
    expect(p.pattern.points.map((q) => q.yObs)).toEqual([50, 53, 54]);
    expect(p.calc).toEqual([49, 52, 52]);
    expect(p.leftOut.map((r) => r.line)).toEqual([2]);
  });

  it("the format is told from the numbers as they are read", () => {
    const type = (text: string): string => detectDataFormat({ text, filename: "a.txt" }).dataType;
    // Split at every comma these were whole h, k, l.
    expect(type("1,5 2,0 3,1\n1,6 2,0 3,2\n1,7 2,1 3,0")).toBe("powder");
    expect(detectDataFormat({ text: "50,02 1234,5\n50,04 1300,1\n50,06 1250,2", filename: "a.txt" }).note).toContain("x up to 50.1");
    expect(type("1 0 0 100,5 5,2\n2 0 0 90,5 5,1\n3 0 0 80,1 4,2")).toBe("single-crystal");
    expect(type("1,0,0,100,5\n1,1,0,90,5\n1,2,0,80,4")).toBe("single-crystal");
  });
});

describe("what the user is told", () => {
  it("the page's words", () => {
    const l = (n: number) => ({ line: n, text: "" });
    expect(leftOutNote([])).toBe("");
    expect(leftOutText([l(17)])).toBe("1 row left out (line 17: a field empty, missing or not a number)");
    expect(leftOutNote([l(17), l(40), l(52)])).toBe(", 3 rows left out (lines 17, 40 and 52: a field empty, missing or not a number)");
    expect(leftOutText([l(1), l(2), l(3), l(4)])).toContain("4 rows left out (lines 1, 2, 3, …:");
  });

  it("MCP gives the count and the lines, and nothing where every row is read", () => {
    const text = "10 1200 34\n11 1210 35\n12 x 35\n13 1250 35\n14 1260 35\n";
    expect(parse_powder_data({ text, filename: "a.xy" }).summary).toMatchObject({ points: 4, rowsLeftOut: { count: 1, lines: [3] } });
    expect(parse_powder_data({ text: text.replace("x", "1220"), filename: "a.xy" }).summary).not.toHaveProperty("rowsLeftOut");
    expect(parse_pdf_data({ text: "1.0 0.5\n1.1 x\n1.2 0.3\n1.3 0.2\n", filename: "a.gr" }).summary).toMatchObject({ points: 3, rowsLeftOut: { count: 1, lines: [2] } });
    expect(parse_single_crystal_data({ text: "1 0 0 100 5\n2 0 0 90 x5\n3 0 0 80 4\n" })).toMatchObject({ kept: 2, dropped: 1, problems: [{ line: 2, expected: "h k l I σ", found: "2 0 0 90 x5" }] });
    expect(() => parse_powder_data({ text: "10 a\n11 b\n", filename: "a.xy" })).toThrow(/fewer than 3 usable data rows/);
  });

  it("the single-crystal page counts them as dropped", () => {
    expect(loadReflectionDataset("1 0 0 100 5\n2 0 0 90 x5\n3 0 0 80 4\n", exampleStructure(), "d", "list.txt")).toMatchObject({ kept: 2, dropped: 1 });
  });
});

describe("every way of writing one table", () => {
  const SEPARATORS: Record<string, string> = { space: " ", spaces: "   ", tab: "\t", semicolon: ";", comma: ",", "comma space": ", " };
  const DECIMALS = [".", ","];
  const THOUSANDS = ["", ",", ".", " ", "'"];

  it("gives the numbers written or an error, never other numbers", () => {
    const u = mulberry32(25);
    const outcome = new Map<string, Set<string>>();
    // Read wrong where no number shows it (no piece starts with a zero, every row is cut alike): docs/LIMITATIONS.md.
    const twoWays = new Set<string>();
    for (let trial = 0; trial < 40; trial++) {
      const n = 8 + Math.floor(u() * 60);
      const x0 = [5, 9.5, 90, 995, 4000][trial % 5]!;
      const step = [0.02, 0.1, 0.5, 1, 7.25][Math.floor(u() * 5)]!;
      const level = [3, 700, 990, 25000][Math.floor(u() * 4)]!;
      const places = [2, Math.floor(u() * 4), Math.floor(u() * 4)];
      const columns = u() < 0.3 ? 2 : 3;
      const truth = Array.from({ length: n }, (_, i) => [x0 + i * step, level * (0.7 + 0.6 * u()), Math.sqrt(level) * (0.8 + 0.4 * u())].slice(0, columns).map((v, c) => Number(v.toFixed(places[c]))));
      for (const [name, separator] of Object.entries(SEPARATORS)) for (const decimal of DECIMALS) for (const thousands of THOUSANDS) {
        if (thousands === decimal) continue;
        const write = (v: number, c: number): string => {
          const [whole, rest] = v.toFixed(places[c]).split(".") as [string, string | undefined];
          return whole.replace(/\B(?=(\d{3})+$)/g, thousands) + (rest === undefined ? "" : decimal + rest);
        };
        const written = truth.map((r) => r.map(write).join(separator));
        const key = `${name} | ${decimal} | ${thousands || "none"}`;
        let got: (number | undefined)[][] | null = null;
        try { got = rows(written.join("\n")); } catch { /* refused */ }
        (outcome.get(key) ?? outcome.set(key, new Set()).get(key)!).add(got === null ? "refused" : got.length === n ? "read" : "some rows left out");
        if (got === null) continue;
        const known = new Set(truth.map((r) => r.join("/")));
        const wrong = got.find((r) => !known.has(r.join("/")));
        // One character for two jobs: 9,50,535,231,25 is five numbers or 9.50, 535.231, 25; 9.50 21 812.225 164.93 is four or three.
        const between = separator.trim() || " ";
        if (wrong && (decimal === between || thousands === between)) { twoWays.add(key); continue; }
        expect(wrong, `${key}: read from a table such as “${written[0]}”`).toBeUndefined();
      }
    }
    // Decimal points without a thousands separator are read whatever separates the columns.
    for (const name of Object.keys(SEPARATORS)) expect([...outcome.get(`${name} | . | none`)!], name).toEqual(["read"]);
    // Decimal commas are read in some of the tables: those where every number has one.
    for (const name of ["space", "tab", "semicolon"]) expect(outcome.get(`${name} | , | none`)!.has("read"), name).toBe(true);
    for (const key of twoWays) expect(outcome.get(key)!.has("refused"), key).toBe(true);
  });
});

describe("long files", () => {
  it.each([";", ",", "\t", " "])("300,000 rows separated by “%s” are read without a stack overflow", (separator) => {
    const text = Array.from({ length: 300000 }, (_, i) => `${(5 + i * 0.0004).toFixed(4)}${separator}${1000 + (i % 977)}`).join("\n");
    expect(read(text).pattern.points).toHaveLength(300000);
  });
});

describe("files that were read right are read the same", () => {
  it("the bundled patterns, number for number as a plain split at spaces", () => {
    for (const file of ["examples/mcp/mn3ga_30k_sim.xye", "src/examples/datasets/mn3ga_powgen_600k.dat", "examples/mcp/gata4se8_299k.gr"]) {
      const text = readFileSync(file, "utf8");
      const start = Math.max(0, text.split(/\r?\n/).findIndex((l) => /start data/i.test(l)));
      const lines = numberedLines(text).slice(start);
      const plain = lines.map((l) => l.text.trim()).filter((l) => /^[+-]?[.\d]/.test(l)).map((l) => l.split(/\s+/).map(Number));
      const table = readNumberTable(lines);
      expect(table.rows.map((r) => r.values), file).toEqual(plain);
      expect(table.rows.every((r) => r.fits), file).toBe(true);
    }
  });
});
