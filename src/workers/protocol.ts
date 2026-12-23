/**
 * Typed request/response protocol for the compute worker. Payloads are plain
 * JSON (structured-clone-safe): domain models are methods-free data types.
 */

import type { StructureModel } from "@/core/crystal/types";
import type { MagneticModel } from "@/core/magnetic/types";
import type { PdfPattern, PowderPattern, SingleCrystalDataset } from "@/core/diffraction/types";
import type {
  ParameterBinding,
  LinearRestraint,
  RefinementOptions,
  RefinementParameter,
  RefinementResult,
} from "@/core/refinement/types";
import type { PeakShape } from "@/core/diffraction/profile";
import type { BackgroundType } from "@/core/diffraction/background";
import type { StageKinds } from "@/core/workflow/structureRefinement";
import type { LeBailPrefitResult } from "@/core/workflow/leBailPrefit";
import type { TofCalibration } from "@/core/workflow/leBail";
import type { JointTwoPhaseFit, JointTwoPhaseOptions, TwoPhaseAverageModel, TwoPhaseLocalModel } from "@/core/workflow/pdfTwoPhaseJoint";

export interface RefinePowderRequest {
  readonly type: "refinePowder";
  readonly requestId: number;
  readonly structure: StructureModel;
  /** Additional crystallographic phases; when present the pattern is refined as
   *  a multi-phase sum (shared instrument, per-phase scale/cell/atoms). */
  readonly extraPhases?: readonly StructureModel[];
  readonly pattern: PowderPattern;
  readonly parameters: RefinementParameter[];
  readonly bindings: ParameterBinding[];
  readonly restraints?: readonly LinearRestraint[];
  readonly shape: PeakShape;
  readonly eta?: number;
  /** Apply the 2θ Lorentz factor. Default true; false for pre-reduced I(Q). */
  readonly lorentz?: boolean;
  readonly backgroundType?: BackgroundType;
  readonly calculatedWeights?: boolean;
  /**
   * When present, run a staged (guided) refinement unlocking these kind-groups
   * in order instead of a single co-refinement of all free parameters.
   */
  readonly staged?: readonly StageKinds[];
  /** Restrict refinement to an inclusive abscissa window; omit for full range. */
  readonly fitRange?: { readonly min?: number; readonly max?: number };
  readonly options?: Partial<RefinementOptions>;
  /**
   * Opt into the WebGPU structure-factor kernel for the parallel Jacobian
   * (single-phase, non-staged powder only). Default off: the exact f64 CPU pool
   * stays the reference path. When on, |F|² is the kernel's validated ~5e-7 f32
   * approximation and the fit converges to the same minimum (see
   * gpuPowderEvaluator); falls back to the CPU pool if WebGPU is unavailable.
   */
  readonly useGpu?: boolean;
}

/** Real-space PDF refinement: fit the structure to an observed reduced G(r)
 *  (uniform weights, Rw over G — see core/workflow/pdf.ts). Flat co-refinement
 *  of the free parameters, or the staged sequence when `staged` is present. */
export interface RefinePdfRequest {
  readonly type: "refinePdf";
  readonly requestId: number;
  readonly structure: StructureModel;
  /** Additional crystallographic phases: when present the G(r) is refined as a
   *  multi-phase sum (per-phase scale/cell/atoms/δ, shared Qdamp/Qbroad). */
  readonly extraPhases?: readonly StructureModel[];
  readonly pattern: PdfPattern;
  readonly parameters: RefinementParameter[];
  readonly bindings: ParameterBinding[];
  readonly restraints?: readonly LinearRestraint[];
  readonly staged?: readonly StageKinds[];
  /** Restrict the fit to an inclusive r-window (Å); omit for the full grid. */
  readonly fitRange?: { readonly min?: number; readonly max?: number };
  readonly options?: Partial<RefinementOptions>;
}

/** Magnetic PDF co-refinement: the nuclear G(r) plus the Frandsen unnormalized
 *  magnetic d_mag(r) in ONE residual (see core/workflow/mpdf.ts). The magnetic
 *  model rides along so moment parameters drive the spin field; the refined
 *  model is recovered caller-side with `applyMagneticMoments`, exactly as on the
 *  magnetic powder path. */
export interface RefineMpdfRequest {
  readonly type: "refineMpdf";
  readonly requestId: number;
  readonly structure: StructureModel;
  readonly magnetic: MagneticModel;
  readonly pattern: PdfPattern;
  readonly parameters: RefinementParameter[];
  readonly bindings: ParameterBinding[];
  readonly restraints?: readonly LinearRestraint[];
  readonly staged?: readonly StageKinds[];
  /** Restrict the fit to an inclusive r-window (Å); omit for the full grid. */
  readonly fitRange?: { readonly min?: number; readonly max?: number };
  readonly options?: Partial<RefinementOptions>;
}

/** Le Bail cell pre-fit (escape local minima): refine the cell against peak
 *  positions with free intensities, off the main thread. See leBailPrefit.ts. */
export interface LeBailPrefitRequest {
  readonly type: "leBailPrefit";
  readonly requestId: number;
  readonly structure: StructureModel;
  readonly pattern: PowderPattern;
  readonly cellParameters: RefinementParameter[];
  readonly cellBindings: ParameterBinding[];
  readonly shape: PeakShape;
  readonly eta?: number;
  readonly fitRange?: { readonly min?: number; readonly max?: number };
  /** TOF diffractometer calibration — required for a TOF pattern. */
  readonly tof?: TofCalibration;
  /** The Prefit's wider reach on 2θ: an unsettled fit tried again from the low-angle end up (leBailPrefit.ts). */
  readonly lowAngleFirst?: boolean;
}

export interface RefineSingleCrystalRequest {
  readonly type: "refineSingleCrystal";
  readonly requestId: number;
  readonly structure: StructureModel;
  readonly dataset: SingleCrystalDataset;
  readonly parameters: RefinementParameter[];
  readonly bindings: ParameterBinding[];
  readonly options?: Partial<RefinementOptions>;
}

export interface RefineMagneticRequest {
  readonly type: "refineMagnetic";
  readonly requestId: number;
  readonly structure: StructureModel;
  readonly magnetic: MagneticModel;
  readonly dataset: SingleCrystalDataset;
  readonly parameters: RefinementParameter[];
  readonly bindings: ParameterBinding[];
  readonly options?: Partial<RefinementOptions>;
}

/**
 * Problem definition for an EVALUATOR worker — a pool member that holds a
 * replica of the refinement problem and evaluates value-sets for the parallel
 * Jacobian. The replica is a pure function of this spec, so its outputs are
 * bit-identical to the driver's own problem.
 */
export type EvaluatorSpec =
  | {
      readonly kind: "powder";
      readonly structure: StructureModel;
      readonly pattern: PowderPattern;
      readonly parameters: RefinementParameter[];
      readonly bindings: ParameterBinding[];
      readonly restraints?: readonly LinearRestraint[];
      readonly shape: PeakShape;
      readonly eta?: number;
      readonly lorentz?: boolean;
      readonly backgroundType?: BackgroundType;
      readonly calculatedWeights?: boolean;
      readonly fitRange?: { readonly min?: number; readonly max?: number };
    }
  | {
      readonly kind: "magneticPowder";
      readonly structure: StructureModel;
      readonly magnetic: MagneticModel;
      readonly pattern: PowderPattern;
      readonly parameters: RefinementParameter[];
      readonly bindings: ParameterBinding[];
      /** Additional (non-magnetic) crystallographic phases: their nuclear peaks
       *  join the profile, and their bindings are routed away from the primary. */
      readonly extraPhases?: readonly { readonly structure: StructureModel; readonly id: string }[];
      readonly shape: PeakShape;
      readonly eta?: number;
      readonly lorentz?: boolean;
      readonly backgroundType?: BackgroundType;
      readonly calculatedWeights?: boolean;
      readonly fitRange?: { readonly min?: number; readonly max?: number };
    }
  | {
      readonly kind: "multiPhasePowder";
      readonly phases: readonly { readonly structure: StructureModel; readonly id: string }[];
      readonly pattern: PowderPattern;
      readonly parameters: RefinementParameter[];
      readonly bindings: ParameterBinding[];
      readonly restraints?: readonly LinearRestraint[];
      readonly shape: PeakShape;
      readonly eta?: number;
      readonly lorentz?: boolean;
      readonly backgroundType?: BackgroundType;
      readonly calculatedWeights?: boolean;
      readonly fitRange?: { readonly min?: number; readonly max?: number };
    }
  | {
      readonly kind: "pdf";
      readonly structure: StructureModel;
      /** Additional phases → the multi-phase G(r) sum. */
      readonly extraPhases?: readonly StructureModel[];
      readonly pattern: PdfPattern;
      readonly parameters: RefinementParameter[];
      readonly bindings: ParameterBinding[];
      readonly restraints?: readonly LinearRestraint[];
      readonly fitRange?: { readonly min?: number; readonly max?: number };
    }
  | {
      readonly kind: "mpdf";
      readonly structure: StructureModel;
      readonly magnetic: MagneticModel;
      readonly pattern: PdfPattern;
      readonly parameters: RefinementParameter[];
      readonly bindings: ParameterBinding[];
      readonly restraints?: readonly LinearRestraint[];
      readonly fitRange?: { readonly min?: number; readonly max?: number };
    }
  | {
      readonly kind: "singleCrystal";
      readonly structure: StructureModel;
      readonly dataset: SingleCrystalDataset;
      readonly parameters: RefinementParameter[];
      readonly bindings: ParameterBinding[];
    }
  | {
      readonly kind: "magneticSingleCrystal";
      readonly structure: StructureModel;
      readonly magnetic: MagneticModel;
      readonly dataset: SingleCrystalDataset;
      readonly parameters: RefinementParameter[];
      readonly bindings: ParameterBinding[];
    };

export interface InitEvaluatorRequest {
  readonly type: "initEvaluator";
  readonly requestId: number;
  readonly spec: EvaluatorSpec;
  /**
   * Request that this evaluator source |F|² from the WebGPU structure-factor
   * kernel (single-phase powder only). The worker feature-detects WebGPU and
   * reports back whether it actually engaged (EvaluatorReady.gpu); when it can't,
   * it silently serves the CPU forward model, so this is only ever a hint.
   */
  readonly useGpu?: boolean;
  /**
   * Make this evaluator one shard of a split pool (single-phase PDF only):
   * it holds only the pairs its block of the model grid can see, and answers
   * `evaluate` and `analytic` with that block (core/workflow/pdf `PdfSplit`).
   */
  readonly shard?: { readonly index: number; readonly count: number };
}

export interface EvaluateRequest {
  readonly type: "evaluate";
  readonly requestId: number;
  readonly sets: Record<string, number>[];
}

/** A shard's block of the analytic columns at the free values (split pool only). */
export interface AnalyticRequest {
  readonly type: "analytic";
  readonly requestId: number;
  readonly freeIds: string[];
  readonly freeValues: number[];
}

/**
 * One worker's share of a split pool's termination: rows
 * [offset, offset + length) of the band-limited sum of every curve
 * (pdf/termination `bandLimitWindow`; workers/pdfSplitPool `BandLimitJob`).
 * It needs no problem replica, so any worker answers it.
 */
export interface BandLimitBatchRequest {
  readonly type: "bandLimitBatch";
  readonly requestId: number;
  /** The whole model curves (each row sums over all of its curve). */
  readonly curves: Float64Array[];
  readonly r0: number;
  readonly step: number;
  readonly qmax: number;
  readonly offset: number;
  readonly length: number;
}

/**
 * The joint two-phase ξ fit (core/workflow/pdfTwoPhaseJoint): the average
 * model's free rows, the length and a refined together, G_loc from `local`.
 * The forms in `fits` run one after the other in this worker, each from its
 * own start (the two-step fit's length and a).
 */
export interface RefinePdfTwoPhaseRequest {
  readonly type: "refinePdfTwoPhase";
  readonly requestId: number;
  readonly average: TwoPhaseAverageModel;
  readonly local: TwoPhaseLocalModel;
  readonly range: { readonly min: number; readonly max: number };
  readonly fits: readonly Pick<JointTwoPhaseOptions, "form" | "start">[];
  readonly localRows?: JointTwoPhaseOptions["localRows"];
  readonly rho0?: JointTwoPhaseOptions["rho0"];
}

export type ComputeRequest =
  | AnalyticRequest
  | RefinePdfTwoPhaseRequest
  | BandLimitBatchRequest
  | RefinePowderRequest
  | RefinePdfRequest
  | RefineMpdfRequest
  | RefineSingleCrystalRequest
  | RefineMagneticRequest
  | LeBailPrefitRequest
  | InitEvaluatorRequest
  | EvaluateRequest;

export interface ComputeSuccess {
  readonly requestId: number;
  readonly ok: true;
  readonly result: RefinementResult;
  /**
   * The calculated data points the refinement ended on (engine
   * `yCalcOfResult`), beside the result and not in it: the client records it
   * for the result object it hands on, so the caller draws the fit without
   * evaluating the model again. Transferred, not copied.
   */
  readonly yCalc?: Float64Array;
}

/** Acknowledgement that an evaluator worker built its problem replica. */
export interface EvaluatorReady {
  readonly requestId: number;
  readonly ok: true;
  readonly ready: true;
  /** Whether the worker engaged the WebGPU |F|² path (requested via useGpu). */
  readonly gpu?: boolean;
}

/** Evaluation results, ordered like the request's `sets`. */
export interface EvaluateSuccess {
  readonly requestId: number;
  readonly ok: true;
  readonly results: Float64Array[];
}

export interface ComputeFailure {
  readonly requestId: number;
  readonly ok: false;
  readonly error: string;
  /** The error was a ModelDomainError (a point outside the model's domain), rethrown as one by the pool. */
  readonly domain?: boolean;
}

/** A shard's block of every analytic column, null where finite differences apply. */
export interface AnalyticSuccess {
  readonly requestId: number;
  readonly ok: true;
  readonly columns: (Float64Array | null)[];
}

/** A worker's rows of each curve's termination, in the request's order. */
export interface BandLimitSuccess {
  readonly requestId: number;
  readonly ok: true;
  readonly curves: Float64Array[];
}

/** Result of a Le Bail cell pre-fit. */
export interface LeBailPrefitSuccess {
  readonly requestId: number;
  readonly ok: true;
  readonly leBail: LeBailPrefitResult;
}

/** The joint two-phase fits, in the order asked. */
export interface TwoPhaseSuccess {
  readonly requestId: number;
  readonly ok: true;
  readonly twoPhase: JointTwoPhaseFit[];
}

export type ComputeResponse = ComputeSuccess | EvaluatorReady | EvaluateSuccess | AnalyticSuccess | BandLimitSuccess | LeBailPrefitSuccess | TwoPhaseSuccess | ComputeFailure;

/** Per-cycle progress emitted during a powder refinement (before the final
 *  response), so the UI can animate the calculated curve as it converges. */
export interface ComputeProgress {
  readonly requestId: number;
  readonly progress: { readonly yCalc: number[]; readonly rWeighted: number };
}

/** Anything the worker may post back: progress ticks then a final response. */
export type WorkerMessage = ComputeResponse | ComputeProgress;
