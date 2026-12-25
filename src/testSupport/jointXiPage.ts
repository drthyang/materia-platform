/** What the joint ξ fit's page tests share (pdfJointXi.test.ts, pdfJointXiRecheck.test.ts). */
import {
  withLocalStructure, type PdfCompute, type PdfPageModel,
} from "@/app/pdfPage";
import { crossoverPage, LOCAL_BOX } from "@/testSupport/twoPhaseXiPage";
import type { JointTwoPhaseFit } from "@/core/workflow/pdfTwoPhaseJoint";
import type { RefinementResult } from "@/core/refinement/types";

/** A joint fit as the worker returns it, of the form and length given. */
export function jointFit(form: "exp" | "sphere", length: number, average: Record<string, number>): JointTwoPhaseFit {
  return {
    form, length, determined: true, esd: 0.2, esdUnscaled: 0.1, interval: { lo: length - 0.2, hi: length + 0.2 }, interval95: { lo: length - 0.392, hi: length + 0.392 },
    amplitude: 0.9, amplitudeEsd: 0.01, scale: 1, rw: 0.05, status: "converged", iterations: 7, average, points: 100, independent: 40, warnings: [],
  };
}

/** A client that records the requests and answers them without refining. */
export function fakeClient(): { client: PdfCompute; asked: { call: string; req: Record<string, unknown> }[] } {
  const asked: { call: string; req: Record<string, unknown> }[] = [];
  const client = {
    refinePdfTwoPhase: async (req: Record<string, unknown>) => {
      asked.push({ call: "refinePdfTwoPhase", req });
      const avg = Object.fromEntries((req.average as { parameters: { id: string; value: number; fixed: boolean }[] }).parameters.filter((p) => !p.fixed).map((p) => [p.id, p.value + 1]));
      return [jointFit("exp", 6.1, avg), jointFit("sphere", 16.2, avg)];
    },
    refinePdfParallel: async (req: Record<string, unknown>): Promise<RefinementResult> => {
      asked.push({ call: "refinePdfParallel", req });
      const params = req.parameters as { id: string; value: number; fixed: boolean }[];
      return { status: "converged", parameters: Object.fromEntries(params.map((p) => [p.id, p.fixed ? p.value : p.value * 1.01])), esd: {}, agreement: { rFactor: 0.05, rWeighted: 0.06 }, history: [] };
    },
  } as unknown as PdfCompute;
  return { client, asked };
}

/** The crossover page with the demo's structure loaded again as the local structure, its rows at the box's local values. */
export function withMatchingStructure(): { page: PdfPageModel; box: PdfPageModel } {
  const { page, local } = crossoverPage();
  const loaded = withLocalStructure(page, page.loaded, "GaTa4Se8 local");
  const ls = loaded.localStructure!;
  return { page: { ...loaded, localStructure: { ...ls, parameters: ls.parameters.map((p) => ({ ...p, value: local[p.id] ?? p.value })), window: LOCAL_BOX } }, box: page };
}
