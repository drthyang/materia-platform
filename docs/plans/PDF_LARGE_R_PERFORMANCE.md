# PDF Large-$r$ Refinement Performance — Coding-Agent Implementation Plan

> [!IMPORTANT]
> **Highest Priority — Physics & Scientific Accuracy**
> Every change in this plan preserves the exact Farrow et al. (2007) real-space PDF equations, the $\pm 5\sigma$ Gaussian evaluation window, the exact direct $Q_{\max}$ `sinc` termination convolution, uniform weighting, and the Levenberg–Marquardt solver rules in `float64`.
> - **No approximations allowed:** Do **not** introduce $r$-histogram binning approximations, `float32` WebGPU pair kernels, or cyclic-FFT `bandLimit` approximations on full $G(r)$ curves.
> - **Two-stage commit discipline:** Land **Track 1 (Commits 1–5)** first under a strict `Object.is` bit-identity gate before starting **Track 2 (Commits 6–8)** under the round-off gates of §4.0 and the `< 1e-6 esd` gate.
> - **Track 2 is exact physics, not exact bits:** Commits 7 and 8 change the order or the arithmetic of a floating-point sum. The model is unchanged; the result moves by round-off, of the size the present sum already carries (§4.0).

> [!NOTE]
> **Review, 2026-12-09.** This is the plan as drafted, corrected after a read against the code. What changed from the draft:
> - **Commit 8:** the shard rule is replaced. The draft's rule (call `Math.exp` when a peak's centre is outside the block) breaks the split's bit-identity; the rule here anchors on the whole grid.
> - **Commit 7:** the symmetry guard gets a position tolerance and a check on every derivative request; `partials.ts` and `mpdf.ts` join the file list.
> - **Commit 6:** the closed form of $\partial M_{22}/\partial\alpha$ is corrected (the draft's was short by a factor $c$); the anisotropic-ADP case is decided (finite differences where the rotation rescales).
> - **Gates:** the Track 2 tolerances are stated against the pair-sum magnitude, not $\max|G|$ alone (§4.0).
> - **Commits 1, 3, 5:** a cache-order test, a cap on the lookup tables, and the 16-worker pool limited to the split case.
>
> The timings in §1 are the draft's and were not re-measured.

---

## 1. Problem Diagnosis & Measured Baseline

In [forwardModel.ts](../../src/core/pdf/forwardModel.ts#L247-L266), `computeGofR` evaluates `Math.exp(-dr * dr * invTwoSig2)` across $\pm 5\sigma_{ij}$ for every ordered atom pair within $r_{\max} + \text{reach}$, where:

$$\sigma_{ij}(r) = \sigma'_{ij}\sqrt{1 - \frac{\delta_1}{r} - \frac{\delta_2}{r^2} + Q_{\text{broad}}^2 r^2}$$

1. **Asymptotic $O(r_{\max}^4)$ scaling when $Q_{\text{broad}} > 0$:** Pair count grows as $O(r_{\max}^3)$, while $\sigma_{ij}(r) \sim \sigma'_{ij} Q_{\text{broad}} r$ grows linearly with $r$ at large $r$, widening each pair's $\pm 5\sigma / \Delta r$ inner loop to 150–300+ grid points (`0.7–2+ billion` `Math.exp` calls per evaluation at 75–100 Å).
2. **Redundant full evaluations per LM cycle:**
   - `pdfScale` is not in `analyticColumns`, so [engine.ts](../../src/core/refinement/engine.ts#L372-L377) runs a full `calculate(scale + h)` pair sum every iteration just to rescale the curve.
   - `cellLength` and `cellAngle` use central finite differences ([workflow/pdf.ts](../../src/core/workflow/pdf.ts#L466-L470)), running $2 \times N_{\text{cell}}$ full pair re-enumerations + pair sums + terminations every iteration (2 in cubic, 4 in hexagonal/tetragonal, 6 in orthorhombic, 8 in monoclinic, 12 in triclinic).
   - Zero-step exits (`!stepAccepted`) recompute the entire final Jacobian at unchanged `freeValues` ([engine.ts](../../src/core/refinement/engine.ts#L932-L934)).
   - Post-fit UI rendering (`view.curves` → `pdfCurves` in [pdfPage.ts](../../src/app/pdfPage.ts#L462)) and MCP `refine_pdf` ([mcp/tools.ts](../../src/mcp/tools.ts#L1645)) discard `refineCore`'s converged `yCalc` and recompute the entire 100 Å curve single-threaded (10–25 s UI freeze).
3. **Symmetry & mirror pair redundancy:** Every atom in a Wyckoff orbit is enumerated as an independent origin `i`, and every unordered pair is summed twice as $(i, j, \mathbf{T})$ and $(j, i, -\mathbf{T})$ ($26\times$ redundant pair work in $F\bar{4}3m$ `GaTa4Se8`).
4. **Main-thread $O(N_{\text{grid}}^2)$ termination bottleneck:** `EvaluatorPool` runs `finish` and `finishColumns` (`bandLimit`) serially on the browser UI thread ([computeClient.ts](../../src/workers/computeClient.ts#L221-L244)), blocking the UI for 3–12 s per cycle at 75–100 Å.

### Baseline Single-Core Timings (`GaTa4Se8`, $F\bar{4}3m$, 52 atoms/cell, aniso ADP, $\Delta r = 0.01\text{ Å}$, $Q_{\max} = 25\text{ Å}^{-1}$, $Q_{\text{broad}} = 0.015\text{ Å}^{-1}$)

| Fit Window | Model Grid | Ordered Pairs | `CompactPairs.build` | Chunk Decode | 1× `computeGofR` | 1× `bandLimit` | `analyticColumns` (11 cols) | Extra FD Evals (`pdfScale` + `cell_a`) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **1.5–25 Å** | 2,650 | 211,552 | 36 ms | 29 ms | 375 ms | 21 ms | 1,044 ms | 3× full evals (~1.2 s) |
| **1.5–50 Å** | 5,151 | 1,477,192 | 46 ms | 80 ms | 2,357 ms | 32 ms | 7,383 ms | 3× full evals (~7.3 s) |
| **1.5–75 Å** | 7,651 | 4,737,368 | 143 ms | 455 ms | 9,652 ms | 297 ms | 29,279 ms | 3× full evals (~30.3 s) |
| **1.5–100 Å** | 10,153 | ~11.1 M | ~340 ms | ~1.1 s | ~26,000 ms | ~650 ms | ~80,000 ms | 3× full evals (~81 s) |

---

## 2. Architecture & Codebase Invariants (Read Before Editing)

1. **No React or Worker imports in `src/core/`:** Everything under `src/core/` must remain pure TypeScript.
2. **Keep Vite's literal Worker constructor:** In [computeClient.ts](../../src/workers/computeClient.ts#L59-L61), `new Worker(new URL("./compute.worker.ts", import.meta.url), { type: "module" })` must remain literal inline so Vite emits a module worker chunk rather than a broken `data:` URL.
3. **Never pollute `.materia` project files or `RefinementResult` equality snapshots:** `PdfWorkspace.refinement.lastResult` is saved into `.materia` JSON files ([projectIo.ts](../../src/app/projectIo.ts)) and checked by schema validators (`src/core/project/validate.ts`) and `.toEqual` unit tests. Pass converged `yCalc` via a `WeakMap<RefinementResult, Float64Array>` helper + worker response side-field, **not** as an enumerable field on `RefinementResult`.
4. **Never switch `bandLimit` on full $G(r)$ to `"fft"`:** As documented in [termination.ts](../../src/core/pdf/termination.ts#L15-L35), cyclic FFT termination has $70\times$ larger rounding error due to the alternating $1/x$ `sinc` tail, which finite differences divide by $h \sim 10^{-6}$ (corrupting FD oracles and mPDF Jacobians). Keep `"exact"` direct summation.
5. **Lockstep value path in `gradients.ts`:** `computeGofRWithColumns` in [gradients.ts](../../src/core/pdf/gradients.ts#L106-L115) computes `g` alongside `columns`, and [pdfAnalyticJacobian.test.ts](../../src/core/workflow/pdfAnalyticJacobian.test.ts) pins `g` bit-identical to `computeGofR`. Any change to `computeGofR`'s pair sum or Gaussian loop must be mirrored identically in `computeGofRWithColumns` (and `computePartialsGofR` in [partials.ts](../../src/core/pdf/partials.ts) where partials sum to total $G(r)$).
6. **Build & Test Commands:**
   - Typecheck: `npm run typecheck` (`tsc -b --noEmit`)
   - Lint: `npm run lint` (`eslint .`)
   - Unit tests: `npm test` (`vitest run`)
   - Production & MCP bundle builds: `npm run build` and `npm run build:mcp`

---

## 3. Track 1 — Strictly Bit-Identical Improvements (`Object.is` Gate)

```mermaid
flowchart LR
  C1["Commit 1: Pre-scale G(r) cache"] --> C2["Commit 2: Zero-step JtJ reuse + WeakMap yCalc"]
  C2 --> C3["Commit 3: CompactPairs.withAdp + code LUT"]
  C3 --> C4["Commit 4: Branchless sliced bandLimit on Worker Pool"]
  C4 --> C5["Commit 5: 16-worker PDF pool + Node/MCP PdfSplit"]
```

### Commit 1: Pre-Scale Curve Cache for `pdfScale`
- **Files:**
  - [src/core/pdf/forwardModel.ts](../../src/core/pdf/forwardModel.ts)
  - [src/core/workflow/pdf.ts](../../src/core/workflow/pdf.ts)
- **Implementation:**
  1. In `forwardModel.ts`, extract `computeUnscaledGofR(cell, atoms, rGrid, params, pairs, groups, block): Float64Array`, which performs lines 220–276 and writes `g[k] = val` (without multiplying by `params.scale`).
  2. Add `scaleGofR(unscaled: Float64Array, scale: number, block?: GridBlock): Float64Array`, allocating `out = new Float64Array(unscaled.length)` and setting `out[k] = scale * unscaled[k]!` for `k = kFirst .. kLast`. Have `computeGofR` call `scaleGofR(computeUnscaledGofR(...), params.scale, block)`. Because `unscaled[k]` holds the exact IEEE-754 `float64` `val`, `scale * unscaled[k]!` is `Object.is` bit-identical to `params.scale * val`.
  3. In `buildPdfProblem` (`workflow/pdf.ts`), build `nonScaleIds` **by exclusion**: every `p.id` in `parameters` except those whose bindings are non-empty and *exclusively* of kind `"pdfScale"`. Key a single-entry cache `{ key: string; blockKey: string; unscaled: Float64Array }` on the resolved values of `nonScaleIds` (plus `block ? `${block.k0}:${block.k1}` : "all"`). On hit inside `modelCurve`, return `scaleGofR(cached.unscaled, params.scale, block)`.
  4. Do the same per phase in `buildMultiPhasePdfProblem` (`workflow/pdf.ts:665–691`), keying each phase's unscaled curve on all resolved parameters affecting that phase except its `pdfScale` binding. (A side gain: a finite-difference set that moves one phase no longer recomputes the others.)
  5. **The cache must not depend on the order of a Jacobian batch.** A single entry holds the last point evaluated, so `calculate(scale + h)` hits only if it comes straight after the base point. It does today, because `buildPdfRefinement` pushes `pdfScale` first (`workflow/pdf.ts:1069`) and `jacobianPlan` emits the sets in parameter order. It does not for a caller's own parameter order (MCP), where a cell `±h` pair may come first and evict the base point. Fix it in the engine, not the cache: have `jacobianPlan` emit the linear columns' sets before the others. The sets are independent evaluations, so the Jacobian is bit-identical in any order.
- **Verification:** Add a unit test in `src/core/pdf/pdf.test.ts` verifying `Object.is` bit-identity of `problem.calculate` across scale changes, tied scale expressions, and `refine` with `pdfScale` free, while asserting `forEachChunk` is invoked only once across `calculate(scale)` and `calculate(scale + h)`. Repeat the count with `pdfScale` **last** in the parameter list and a cell length free: one pair pass for the scale column there too.

---

### Commit 2: Zero-Step Final Jacobian Reuse & Transient Converged `yCalc`
- **Files:**
  - [src/core/refinement/engine.ts](../../src/core/refinement/engine.ts)
  - [src/workers/protocol.ts](../../src/workers/protocol.ts)
  - [src/workers/compute.worker.ts](../../src/workers/compute.worker.ts)
  - [src/workers/computeClient.ts](../../src/workers/computeClient.ts)
  - [src/app/pdfPage.ts](../../src/app/pdfPage.ts)
  - [src/mcp/tools.ts](../../src/mcp/tools.ts)
- **Implementation:**
  1. **Zero-step `jtj` reuse in `refineCore` (`engine.ts`):**
     - Declare `let currentPointJacobian: { jtj: Matrix; floors: number[] } | null = null;` before the `for (let iter = 0; ...)` loop (line 782).
     - Immediately after `const floors = deadColumnFloors(...)` (line 800), store `currentPointJacobian = { jtj, floors }`.
     - Inside `if (trialEval && Number.isFinite(trialEval.chi) && trialEval.chi < current.chi)` (line 860, where `freeValues = trial`), reset `currentPointJacobian = null`.
     - At lines 931–935, if `currentPointJacobian !== null`, use `currentPointJacobian.jtj` and `currentPointJacobian.floors` directly instead of calling `analyticAt` and yielding `finalSets`. (`esdWith` at line 949 is unaffected because it builds its own `withJacobian` over `freeParams + heldWith`.)
  2. **Transient converged `yCalc` side-channel (`engine.ts` + workers + UI/MCP):**
     - In `engine.ts`, maintain `const resultYCalc = new WeakMap<RefinementResult, Float64Array>()` with exported helpers `recordResultYCalc(res: RefinementResult, yCalc: Float64Array): RefinementResult` and `yCalcOfResult(res: RefinementResult): Float64Array | undefined`.
     - Before returning from `refineCore` (both `n === 0` at line 761 and final return at line 1028), record `yCalc.subarray(0, dataLength)` (copied into its own `Float64Array(dataLength)` so restraint rows and oversized buffers aren't retained).
     - In `protocol.ts` and `compute.worker.ts`, include optional `yCalc?: Float64Array` on `RefineResult` worker responses (transferred zero-copy) and re-attach via `recordResultYCalc` in `ComputeClient.run`. (`refineParallel` runs `refineCore` on the client thread, so `resultYCalc` is already populated automatically!)
     - In `pdfPage.ts`: in `View.curves` (lines 451–463), when `!mpdf && !this.multiPhase` and `this.m.result` has `yCalc = yCalcOfResult(this.m.result)` and `!parametersChangedSince(this.m.result, this.m.params)` and `fitRange` matches the fit's window (store `fitRange` on `PdfFit` / check non-zero window or memoize `{ fit, pattern, bindings, fitRange, valuesKey }`), build `{ x, yObs, yCalc: Array.from(yCalc), diff }` directly without calling `pdfCurves(...)`.
     - In `mcp/tools.ts` (`refine_pdf`, lines 1643–1646): if `yCalcOfResult(result)` is present, build `curves` directly from `yCalc` instead of calling `pdfCurves`/`multiPhasePdfCurves`.
     - A result with no recorded `yCalc` (one loaded from a project, or one a staged or multi-start driver rebuilt as a new object) takes the present path: recompute. Never guess a curve for it. Where a driver returns a new result object for the same final point, carry the entry over with `recordResultYCalc`.
- **Verification:**
  - Test in `src/core/refinement/engine.test.ts` that a refinement already at its minimum (`!stepAccepted` on cycle 1) evaluates the Jacobian **once**, not twice, and produces `Object.is` identical `parameters`, `esd`, `agreement`, and `diagnostics`.
  - Test in `src/app/projectIo.test.ts` / `pdfPage` tests that saving a project contains no `yCalc` field and `pageView(withFit(page, fit)).curves.yCalc` is `Object.is` identical to `pdfCurves(...)` with zero extra `calculate` calls.

---

### Commit 3: `CompactPairs.withAdp` & `code → (i, j)` Lookup Tables
- **Files:**
  - [src/core/pdf/pairEnumerator.ts](../../src/core/pdf/pairEnumerator.ts)
  - [src/core/workflow/pdf.ts](../../src/core/workflow/pdf.ts)
- **Implementation:**
  1. In `CompactPairs` (`pairEnumerator.ts:404–495`):
     - **Only while `m * m <= 65536`** (the one- and two-byte code cases): precompute `codeI = new Int32Array(m * m)` and `codeJ = new Int32Array(m * m)` in `CompactPairs.build` (`for a = 0..m-1, b = 0..m-1: codeI[a*m+b] = members[a]!; codeJ[a*m+b] = members[b]!`), and include their `byteLength` in `get bytes()`. Beyond that keep the division: two tables of `m²` entries are 32 MB at 2,000 atoms, against a list built to cost 1–2 bytes a pair.
     - In `forEachChunk`, when the tables exist, replace `const a = Math.floor(code / m); const i = members[a]!; const j = members[code - a * m]!;` with `const i = codeI[code]!; const j = codeJ[code]!;`.
     - This is the smallest gain in the plan (decoding is about 4 % of an evaluation in §1's table). Measure it; drop the tables if they do not pay.
     - Add instance method `withAdp(cell: UnitCell, atoms: readonly ExpandedAtom[]): CompactPairs` that computes only the new `u = new Float64Array(9 * atoms.length)` via `cartesianAdpTensor(cell, a.adp)` and returns a `CompactPairs` sharing `runT`, `runEnd`, `codes`, `codeI`, `codeJ`, `M`, `cart`, `members`, `n`, and `spread`.
  2. In `workflow/pdf.ts`:
     - Split `PAIR_GEOMETRY_KINDS` (keep exported `PAIR_GEOMETRY_KINDS` unchanged for external callers/tests!) by adding `PAIR_POSITION_KINDS = new Set(["cellLength", "cellAngle", "atomX", "atomY", "atomZ", "positionShift"])` and `PAIR_ADP_KINDS = new Set(["bIso", "uAniso"])`.
     - Track `posKey` (over `posIds`) and `adpKey` (over `adpIds`) in `CachedPairs`. When `posKey === kept.posKey`, `colocatedGroups(atoms)` has the same `rep` array as `cachedGroups`, `kept.reach >= needReach`, and `kept.margin >= needMargin`, but `adpKey !== kept.adpKey`: if `kept.pairs instanceof CompactPairs`, update via `kept.pairs.withAdp(cell, atoms)` in $O(N_{\text{atoms}})$ without running `scanPairs`! (If `streamPairs` is active beyond 64 MiB, rebuild `streamPairs`, which is also $O(N_{\text{atoms}})$ setup.) Give the per-atom list (`atomPairs`, `perAtomPairsFor`) the same path, with its own keys.
- **Verification:** Extend `src/core/pdf/compactPairs.test.ts` to test `withAdp` (both isotropic and anisotropic ADP updates, plus the fallback when `colocatedGroups` splits a shared site's ADP) for `Object.is` bit-identity on every chunk field.

---

### Commit 4: Branchless Window-Sliced `bandLimit` & Worker-Pool Offloading
- **Files:**
  - [src/core/pdf/termination.ts](../../src/core/pdf/termination.ts)
  - [src/core/workflow/pdf.ts](../../src/core/workflow/pdf.ts)
  - [src/workers/protocol.ts](../../src/workers/protocol.ts)
  - [src/workers/compute.worker.ts](../../src/workers/compute.worker.ts)
  - [src/workers/computeClient.ts](../../src/workers/computeClient.ts)
- **Implementation:**
  1. In `termination.ts`:
     - Cache the sampled `kernel` (`Float64Array(kernelLen)`) in a small 2-entry cache keyed on `${kernelLen}|${h}|${qmax}`.
     - Add optional parameter `window?: { readonly offset: number; readonly length: number }` to `bandLimit(g, r0, h, qmax, method = "exact", window?)` (defaulting to `{ offset: 0, length: n }`, returning a `Float64Array` of length `window.length` when `window` is passed, or keep `bandLimitWindow(g, r0, h, qmax, offset, length): Float64Array` as a sibling helper so existing `bandLimit` callers and tests keep exact return-length semantics!).
     - Inside `bandLimitWindow` (`"exact"` path), compute only rows `i` from `iStart = offset` to `iEnd = offset + length`:
       ```ts
       for (let i = iStart; i < iEnd; i++) {
         let acc = 0;
         for (let j = 0; j < i; j++) acc += kernel[i - j]! * g[j]!;
         for (let j = i; j < n; j++) acc += kernel[j - i]! * g[j]!;
         out[i - iStart] = acc;
       }
       ```
       Notice `j` runs `0, 1, ..., i - 1, i, ..., n - 1` with exact same products and left-to-right `acc` additions — **100% `Object.is` bit-identical** to `kernel[Math.abs(i - j)]! * g[j]!`, with no `Math.abs`. The rows skipped are the two margins, about 3 % of the grid at 100 Å: the gain of this commit is step 3, which takes the convolution off the UI thread.
     - Apply the odd-reflection loop only for `i` in `[iStart, Math.min(iEnd, iMax))`, subtracting `acc` from `out[i - iStart]`.
  2. In `workflow/pdf.ts` (`finish` and `finishColumns`), call `bandLimitWindow(gModel, modelGrid[0]!, step, qmax, sliceOffset, rWindow.length)`.
  3. **Offload `finish` / `finishColumns` to `EvaluatorPool` workers (`protocol.ts`, `compute.worker.ts`, `computeClient.ts`):**
     - Add worker request `{ type: "bandLimitBatch"; requestId: number; curves: Float64Array[]; r0: number; step: number; qmax: number; offset: number; length: number }` returning `{ requestId: number; ok: true; curves: Float64Array[] }` (using transferable buffers on response).
     - When `terminate === true` in `EvaluatorPool.evaluate` and `EvaluatorPool.analyticColumns`, fan the non-null joined model curves evenly across `this.workers` via `bandLimitBatch` in parallel, then assemble the finished vectors (splicing at `i0` and appending affine restraint entries).
- **Verification:** Add unit tests in `src/core/pdf/termination.test.ts` proving `bandLimitWindow` is `Object.is` bit-identical to `bandLimit(...).subarray(offset, offset + length)` on aligned and non-aligned grids (including `offset < iMax` odd-reflection overlap), and verify `pdfSplit.test.ts` passes bit-identically.

---

### Commit 5: Worker Pool Scaling & `PdfSplit` in Node/MCP
- **Files:**
  - [src/workers/computeClient.ts](../../src/workers/computeClient.ts)
  - [src/mcp/nodeEvaluator.ts](../../src/mcp/nodeEvaluator.ts)
  - [src/mcp/tools.ts](../../src/mcp/tools.ts)
- **Implementation:**
  1. In `computeClient.ts`, parameterize `poolSize(kind?: EvaluatorSpec["kind"]): number` to allow `Math.min(16, cores - 1)` **only for a pool that splits by grid block**: `kind === "pdf"` with no `extraPhases` (the test in `EvaluatorPool.init`). Keep `Math.min(6, cores - 1)` for every other spec, mPDF and multi-phase PDF included: those pools are not split, so each worker holds a whole pair list (up to `PAIR_STORE_BUDGET_BYTES`, 64 MiB), and sixteen of them is a gigabyte in one renderer.
  2. In `nodeEvaluator.ts`, mirror `EvaluatorPool`'s split mode for single-phase `spec.kind === "pdf"` (`!(spec.extraPhases?.length) && size > 1`):
     - Pass `shard: { index, count: size }` when initializing/re-initializing each worker thread (`buildProblemForSpec(spec, shard)`).
     - Support `{ evaluateBlock: sets }`, `{ analyticBlock: { freeIds, freeValues } }`, and `{ bandLimitBatch: ... }` messages in `maybeRunAsEvaluator()`.
     - Expose `splitsEvaluations: true` and `analyticColumns(...)` on `NodeEvaluatorPool`, raising default `maxWorkers` to `16` for PDF specs.
  3. In `mcp/tools.ts` (`refine_pdf`, lines 1602–1637), also run `args.staged === true` over `NodeEvaluatorPool` using `refineStagedAsync` + `stagesFromKindGroups(PDF_STAGE_KINDS)` instead of falling back to single-threaded `runPdfRefinement`.
- **Track 1 Final Gate:** Run `npm run typecheck`, `npm run lint`, `npm run build`, `npm run build:mcp`, and `npm test`. Add a dedicated Track-1 regression test asserting **100% `Object.is` bit-identity** against the uncached single-worker `buildPdfProblem` across `GaTa4Se8` and `sharedSiteWolframite` (both flat and staged).

---

## 4. Track 2 — Exact-Physics, Round-Off-Level Improvements

> [!NOTE]
> Land Commits 6, 7, and 8 **individually**, running the full test suite and each commit's dedicated accuracy gate before moving to the next.

### 4.0 The round-off gates

Before the baseline is subtracted, the pair sum at $r$ is about $P(r) = \text{scale}\cdot 4\pi\rho_0 r$: near 58 at 100 Å for `GaTa4Se8`, where $G$ itself is of order 1. Each `g[k] +=` rounds at the size of the running sum, so the sum's error grows with $P$ and with the number of terms, not with $|G|$.

A synthetic sum of that size (600,000 unit-area Gaussians around 100 Å, $\sigma$ = 0.22 Å, compared with a Neumaier-compensated sum; a model of the loop, not the repo's code) gave:

| | absolute error |
| :--- | ---: |
| the present loop, against the compensated sum | $3\times10^{-12}$ |
| the same terms summed in the reverse order, against the present loop | $5\times10^{-12}$ |
| Commit 8's recurrence, against the present loop | $0.7\times10^{-12}$ ($1.9\times10^{-12}$ at $\sigma$ = 0.5 Å) |

At 30 Å (pair sum 18) all three are $1$–$3\times10^{-13}$. So a gate of $10^{-12}\cdot\max|G|$ sits inside the present round-off at 100 Å, and would fail a correct change. The gates of Commits 7 and 8 are therefore:

- **Curve:** $\max|\Delta G| \le 10^{-12}\cdot\max\bigl(\max|G|,\ P(r_{\max})\bigr)$.
- **Column:** $\max|\Delta\text{col}| \le 10^{-12}\cdot\max\bigl(\max|\text{col}|,\ S\bigr)$, with $S$ the largest running magnitude the column's accumulator reaches (track $\sum|\text{term}|$ per point in the test).
- **A miss is settled by a compensated sum, never by loosening the number.** Sum both versions' terms with Neumaier compensation in the test. If the two compensated sums agree to the gate, the miss was round-off: record the comparison in the report and set the gate from it. If they do not, it is a bug.

### Commit 6: Exact Analytic Jacobian Columns for `cellLength` and `cellAngle`
- **Files:**
  - [src/core/pdf/gradients.ts](../../src/core/pdf/gradients.ts)
  - [src/core/workflow/pdf.ts](../../src/core/workflow/pdf.ts)
  - [src/core/workflow/pdfAnalyticJacobian.test.ts](../../src/core/workflow/pdfAnalyticJacobian.test.ts)
- **Mathematical Derivation:**
  - Let $M(p) = \text{orthogonalizationMatrix}(\text{cell}(p))$ ([unitCell.ts](../../src/core/crystal/unitCell.ts#L120-L133)). Every pair displacement is $\mathbf{r}_{ij} = M (\mathbf{f}_j + \mathbf{t} - \mathbf{f}_i) = r_{ij} \hat{\mathbf{n}}$ (assuming fractional coordinates $\mathbf{f}_a$ do not depend on cell, i.e., `applied.model.riding === undefined`).
  - For a free cell parameter $p$ (which may bind multiple cell fields simultaneously, e.g. `a`, `b`, `c` in cubic or `a`, `b` in hexagonal/tetragonal), let $M' = \frac{\partial M}{\partial p}$ and define the $3\times 3$ strain-rate matrix:
    $$E = M' M^{-1}, \qquad \operatorname{tr}(E) = \frac{1}{V}\frac{\partial V}{\partial p} = -\frac{1}{\rho_0}\frac{\partial \rho_0}{\partial p}$$
  - Closed-form entries of $M'$ from [orthogonalizationMatrix](../../src/core/crystal/unitCell.ts#L120-L133) ($M_{00}=a,\ M_{01}=b\cos\gamma,\ M_{02}=c\cos\beta,\ M_{11}=b\sin\gamma,\ M_{12}=c(\cos\alpha - \cos\beta\cos\gamma)/\sin\gamma,\ M_{22}=c\sqrt{1-\cos^2\alpha-\cos^2\beta-\cos^2\gamma+2\cos\alpha\cos\beta\cos\gamma}/\sin\gamma$, angles in degrees with $\text{DEG} = \pi/180$):
    - $\partial M / \partial a$: only $(0,0) = 1$.
    - $\partial M / \partial b$: $(0,1) = \cos\gamma,\ (1,1) = \sin\gamma$.
    - $\partial M / \partial c$: $(0,2) = \cos\beta,\ (1,2) = M_{12}/c,\ (2,2) = M_{22}/c$.
    - $\partial M / \partial \alpha$: $(1,2) = \text{DEG}\cdot(-c\sin\alpha/\sin\gamma),\ (2,2) = \text{DEG}\cdot c\,\sin\alpha\,(\cos\alpha - \cos\beta\cos\gamma)/(\sin\gamma\,\sqrt{F})$ (in Å per degree; $M_{22} = c\sqrt{F}/\sin\gamma$) — i.e., differentiate $F = 1 - c_\alpha^2 - c_\beta^2 - c_\gamma^2 + 2 c_\alpha c_\beta c_\gamma$ analytically: $\frac{\partial \sqrt{F}}{\partial c_\alpha} = \frac{c_\beta c_\gamma - c_\alpha}{\sqrt{F}}$, and chain through $\frac{\partial c_\alpha}{\partial \alpha} = -\text{DEG}\sin\alpha$ (and analogously for $\beta$ and $\gamma$, including $\gamma$'s $1/\sin\gamma$ quotient rule on $M_{12}$ and $M_{22}$). Sum $\partial M/\partial \text{field}$ across all bindings of parameter $p$.
  - **Anisotropic ADP cell derivative $\frac{\partial U_{\text{cart}, a}}{\partial p}$:**
    - For isotropic sites, $U_{\text{cart}, a} = u_{\text{iso}} I$ has **zero** cell derivative.
    - For anisotropic sites, note that in `expandStructureAtoms`, `rotateUAniso` uses $\tilde{R}_{ij} = R_{ij} a^*_j / a^*_i$ ([adp.ts](../../src/core/crystal/adp.ts#L122-L137)) and `cartesianAdpTensor` forms $M (\tilde{N} U_{\text{rot}} \tilde{N}) M^T$ with $\tilde{N} = \operatorname{diag}(a^*, b^*, c^*)$. Because $\tilde{N} \tilde{R} = R \tilde{N}$ (when `rotationOnUnitAxes` does not snap to 1, or in general differentiating $G^* = (M^T M)^{-1} \implies dG^* = -G^* (dM^T M + M^T dM) G^*$ and $da^*_i = dG^*_{ii} / (2 a^*_i)$), compute exact closed-form $dU_{\text{cart}, a}$ per expanded atom once before the pair loop (taking $< 0.02\text{ ms}$ for the whole unit cell!).
    - *Guard:* If `applied.model.riding !== undefined` (organic riding hydrogens whose fractional positions depend on cell metric) or `rotationOnUnitAxes` is active on a non-conventional axis-mixing primitive cell, return `null` from `modelColumns` for that cell parameter so it falls back cleanly to FD. Do **not** differentiate `rotationOnUnitAxes`: it snaps a ratio within $10^{-9}$ of 1 to exactly 1 (`unitCell.ts:195`), which is a step in the cell parameter.
    - *The rotation test, exactly:* the column is analytic only if, for every operation of an anisotropic site and every $i \ne j$ with $R_{ij} \ne 0$, the ratio $a^*_j/a^*_i$ is 1 within that snap at the current cell **and** the parameter keeps it there ($\partial a^*_i/a^*_i = \partial a^*_j/a^*_j$). Then $\tilde{R} = R$ on both sides of the point, $U_{\text{rot}}$ does not move, and $dU_{\text{cart}} = dA\,U_{\text{rot}}A^T + A\,U_{\text{rot}}\,dA^T$ with $A = M\tilde{N}$, $dA = M'\tilde{N} + M\,d\tilde{N}$. A cell bound as its lattice system asks ($a=b=c$ on one parameter in cubic) passes; `a` freed alone in a cubic group does not, and takes FD.
    - *Already guarded in `modelColumns`, keep:* a parameter another one is tied to (`tieReferencedIds`) and a parameter bound to more than one kind return `null` before the request is built.
  - **Per-pair accumulation in `computeGofRWithColumns` (`gradients.ts`):**
    - Add request variant `{ readonly kind: "cell"; readonly strain: Mat3; readonly trace: number; readonly dUCart: readonly (Mat3 | null)[] | null }`.
    - For each pair $(i, j)$ with distance `r` and unit vector `(pnx, pny, pnz)`:
      ```ts
      const E = req.strain;
      const wx = E[0][0] * pnx + E[0][1] * pny + E[0][2] * pnz;
      const wy = E[1][0] * pnx + E[1][1] * pny + E[1][2] * pnz;
      const wz = E[2][0] * pnx + E[2][1] * pny + E[2][2] * pnz;
      const nEn = pnx * wx + pny * wy + pnz * wz;
      const rPrime = r * nEn;
      let dmsd = 0;
      if (uCartAll || req.dUCart) {
        const dnx = wx - pnx * nEn;
        const dny = wy - pny * nEn;
        const dnz = wz - pnz * nEn;
        if (uCartAll) {
          const Ui = uCartAll[pi]!, Uj = uCartAll[pj]!;
          const sx = (Ui[0][0] + Uj[0][0]) * pnx + (Ui[0][1] + Uj[0][1]) * pny + (Ui[0][2] + Uj[0][2]) * pnz;
          const sy = (Ui[1][0] + Uj[1][0]) * pnx + (Ui[1][1] + Uj[1][1]) * pny + (Ui[1][2] + Uj[1][2]) * pnz;
          const sz = (Ui[2][0] + Uj[2][0]) * pnx + (Ui[2][1] + Uj[2][1]) * pny + (Ui[2][2] + Uj[2][2]) * pnz;
          dmsd += 2 * (sx * dnx + sy * dny + sz * dnz);
        }
        if (req.dUCart) {
          const dUi = req.dUCart[pi], dUj = req.dUCart[pj];
          if (dUi) dmsd += msdMat(dUi, pnx, pny, pnz);
          if (dUj) dmsd += msdMat(dUj, pnx, pny, pnz);
        }
      }
      const D = dSigDSig2 * (dSig2Dr * rPrime + B * dmsd);
      if (rPrime === 0 && D === 0) continue;
      a0 = -peak * (rPrime / r) - peak * D * invSigma;
      a1 = peak * rPrime * invSigma2;
      a2 = peak * D * invSigma3;
      ```
    - Note: remember to set `hasAniso` in `gradients.ts:185` when `anyPosition || anyCell` and `atoms.some(a => a.adp.kind === "anisotropic")`!
    - In the epilogue (`gradients.ts:393–419`), add `case "cell": col[k] = params.scale * env * (col[k]! + fourPiRho0 * req.trace * r); break;`.
    - In `requestsUniformOver` (`gradients.ts:434`), `"cell"` requests with `dUCart` check `same3` on `dUCart[a]` vs `dUCart[r]` across co-located groups (isotropic `"cell"` has `dUCart === null` and is always uniform).
- **Verification Gate:**
  - Extend `src/core/workflow/pdfAnalyticJacobian.test.ts` to assert every `cellLength` and `cellAngle` analytic column matches the Richardson-filtered central-FD oracle (`relTol <= 5e-5`) across:
    1. Cubic (`Ni`, `MnO`, `GaTa4Se8` anisotropic)
    2. Tetragonal (`rutile` anisotropic)
    3. Hexagonal ($a=b, \gamma=120^\circ$)
    4. Monoclinic (`sharedSiteWolframite`, $\beta \ne 90^\circ$, co-located groups)
    5. Triclinic ($a \ne b \ne c, \alpha \ne \beta \ne \gamma$ with anisotropic ADPs and $\delta_1, \delta_2, Q_{\text{broad}}, Q_{\text{damp}}, \text{spdiameter} > 0$)
  - Verify `pdfSplit.test.ts` passes bit-identically across 1–6 shards with cell parameters free.
  - **Tensor-level test, before the column test:** for each of the six cell fields on a triclinic cell, the closed-form $M'$ against a central difference of `orthogonalizationMatrix`, and the closed-form $dU_{\text{cart}}$ per expanded atom against a central difference of the real pipeline (`expandStructureAtoms` → `cartesianAdpTensor`), both to $10^{-8}$ relative. A wrong entry of $M'$ then fails by name, not as a column mismatch.
  - Assert the fallback: `a` freed alone in a cubic group with an anisotropic site returns `null` for that column, and a model with `riding` returns `null` for every cell column.

---

### Commit 7: Wyckoff-Orbit Origin Reduction & Unordered Pair Folding
- **Files:**
  - [src/core/pdf/pairEnumerator.ts](../../src/core/pdf/pairEnumerator.ts)
  - [src/core/pdf/partials.ts](../../src/core/pdf/partials.ts) (reads pair chunks: must apply `mult`)
  - [src/core/workflow/mpdf.ts](../../src/core/workflow/mpdf.ts) (holds its own nuclear pair list)
  - [src/core/pdf/forwardModel.ts](../../src/core/pdf/forwardModel.ts)
  - [src/core/pdf/gradients.ts](../../src/core/pdf/gradients.ts)
  - [src/core/workflow/pdf.ts](../../src/core/workflow/pdf.ts)
- **Mathematical Principle:**
  - When `applied.model.spaceGroup.operations` are Euclidean isometries of the crystal (every expanded atom in Wyckoff orbit $O_s$ has an isometric crystal neighbourhood and every active parameter preserves the child space group), the partial sum $S_i(\theta) = \sum_{j, \mathbf{T}} \phi_{i, j, \mathbf{T}}(\theta)$ is **identical for all $i \in O_s$ and all $\theta$**.
  - Thus $\sum_{i \in O_s} S_i(\theta) = |O_s| \cdot S_{i_0}(\theta)$ and $\frac{\partial}{\partial\theta}\sum_{i \in O_s} S_i(\theta) = |O_s| \cdot \frac{\partial S_{i_0}}{\partial\theta}$ for one representative $i_0 \in O_s$.
  - In addition, for distinct orbit groups $g_a < g_b$, $\sum_{i \in O_a, j \in O_b, \mathbf{T}} \phi_{i, j, \mathbf{T}}(\theta) \equiv \sum_{j \in O_b, i \in O_a, \mathbf{T}} \phi_{j, i, \mathbf{T}}(\theta)$ identically in $\theta$ (since $\hat{\mathbf{n}}_{ji} = -\hat{\mathbf{n}}_{ij}$ preserves $\text{msd}$, $R' = \hat{\mathbf{n}}\cdot\Delta\mathbf{u}$, and $d(\text{msd})$), so we enumerate only $g_a \le g_b$:
    - When $g_a < g_b$: enumerate $i_0 \in O_{g_a}$ against all $j \in O_{g_b}, \mathbf{T}$ with pair multiplicity factor $2 \cdot |O_{g_a}|$.
    - When $g_a = g_b$ and $j = i_0$ (lattice self-images $\mathbf{T} \ne \mathbf{0}$): enumerate only lexicographically positive $\mathbf{T} \succ \mathbf{0}$ (`t1 > 0 || (t1 === 0 && (t2 > 0 || (t2 === 0 && t3 > 0)))`) with pair multiplicity factor $2 \cdot |O_{g_a}|$ (here $\Delta\mathbf{u} = \mathbf{v}_{i_0} - \mathbf{v}_{i_0} = \mathbf{0}$ and $U_i = U_j$, so $+\mathbf{T}$ and $-\mathbf{T}$ are identical in $\theta$).
    - When $g_a = g_b$ and $j \in O_{g_a} \setminus \{i_0\}$: either keep all $\mathbf{T}$ with factor $|O_{g_a}|$ (already reduced by $|O_{g_a}|\times$, simple and bug-proof for intra-orbit position/ADP derivatives!), OR fold via verified inverse coset pairings. Keeping $j \in O_{g_a} \setminus \{i_0\}$ at factor $|O_{g_a}|$ already achieves the full $|O|\times$ orbit speedup + $2\times$ inter-orbit + $2\times$ $P1$/self-translation speedup with zero group-inverse subtlety!
- **Runtime Symmetry Guard (Mandatory Safety Fallback):**
  - Before enabling orbit reduction on `(cell, operations, atoms, provenance, bindings)`:
    1. Verify every operation rotation $R$ satisfies $\|R_{\text{cart}}^T R_{\text{cart}} - I\|_{\max} < 10^{-8}$ where $R_{\text{cart}} = M R M^{-1}$ (rejects cells deformed inconsistently with `spaceGroup.operations`).
    2. Verify every binding in `bindings` targets sites uniformly by label (no raw `atomX`/`atomY`/`atomZ` unless `operations.length === 1`, i.e., $P1$ where $|O_s| = 1$ anyway and unordered folding $g_a < g_b$ / $\mathbf{T} \succ \mathbf{0}$ still holds unconditionally!).
    3. Verify `expandStructureAtoms` orbit closure: applying **every** operation (not only the coset representatives `distinctSiteOps` kept) to each site's representative lands on a member of that site's orbit, **to $10^{-9}$ in each fractional coordinate modulo 1**, with congruent $U_{\text{cart}}$ ($R_{\text{cart}} U_{i_0} R_{\text{cart}}^T = U_j$ to $10^{-10}$ relative). The position tolerance is the point of the check: the expansion merges images within $10^{-3}$ fractional (`almostEqualMod1`, `structureFactor.ts:54`), about 0.01 Å on a 10 Å cell. A site that close to a special position is expanded to a cell that is **not** symmetric, the present sum handles it atom by atom, and an orbit-reduced sum would differ from it far above round-off. Never reuse that $10^{-3}$ here.
    4. If any guard fails, fall back cleanly to the unreduced `CompactPairs` path (where $P1$-style unordered pair folding $(i < j) \lor (i = j \land \mathbf{T} \succ \mathbf{0})$ with factor `2` is STILL 100% valid for `computeGofR` and every derivative request!).
    5. **Run guards 1–3 at every pair-list build**, not once per problem: a refined coordinate can drift to within $10^{-3}$ of a special position, and a cell can leave its lattice system, between two builds.
    6. **Guard the derivative requests too** (a `requestsEquivariantUnder(requests, operations, provenance)` beside `requestsUniformOver`, with the same fallback: the columns pass takes the unreduced list). A symmetric structure does not make every column symmetric. For each operation $g$ taking atom $a$ to $g(a)$, require to $10^{-10}$ relative:
       - `"position"`: $\mathbf{v}_{g(a)} = R_{\text{cart}}\,\mathbf{v}_a$. Fails for a `positionShift` axis that the site's own symmetry does not leave fixed.
       - `"msd"`: equal `constant`, and $T_{g(a)} = R_{\text{cart}}\,T_a\,R_{\text{cart}}^T$. Fails for a free `uAniso` component the site symmetry forbids.
       - `"occupancy"`: equal `dOcc` within an orbit.
       - `"cell"` (Commit 6): the strain commutes with every operation, $R_{\text{cart}}\,E\,R_{\text{cart}}^T = E$, and `dUCart` transforms as a tensor. Fails for `a` freed alone while the cell is still numerically cubic: guard 1 passes at that point, the value is right, and the reduced column would be wrong.
    7. A finite-difference set that breaks the symmetry (`a + h` alone) fails guard 1 and is summed unreduced, while its base point was summed reduced. The two differ by summation round-off (§4.0), which the difference divides by $2h$: about $5\times10^{-12}/2h$, harmless for a cell step of $10^{-4}$ and still below $10^{-5}$ of the column for a coordinate step of $10^{-6}$. State it in the report; do not "fix" it by forcing one path.
- **Data Representation:**
  - Carry `mult: Float64Array` (or fold `mult` into `PairChunk.mult: Float64Array` of length `CHUNK`, `1` on legacy `enumeratePairs` / `pairArraySource`) so `amp = chunk.mult[p]! * pairWeight(weights, pi, pj) * norm / r` in `computeGofR` and `dAmp` in `gradients.ts` (`occupancy` case: multiply `dW` by `chunk.mult[p]!`!) scale cleanly without touching `weights.nEff`, `weights.bAvgAbs2`, or `rho0`.
  - **Make `PairChunk.mult` a required field**, so the compiler stops at every reader of a chunk. There are three kernels, not two: `computeGofR`, `computeGofRWithColumns`, and `computePartialsGofR` (`partials.ts:84`), which must multiply `peak` by `mult` as well (its accumulators are keyed by the unordered element pair, so folding $(i,j)$ with $(j,i)$ is safe there). `workflow/mpdf.ts` and the multi-phase problem reach the pairs through `pairSourceFor` and `computeGofR`; check each call site either passes a reduced list to a kernel that reads `mult` or asks for the unreduced one.
  - With co-located groups (`colocatedGroups`) the orbits are those of the group representatives, and `mult` multiplies the grouped weight. A shard's shell filters the reduced list by $r$ as it does the full one.
  - Optional, for speed only: for $g_a < g_b$ take the origin in the **larger** orbit, so the inner loop runs over the smaller one (factor $2\cdot|O_{\text{origin}}|$ either way).
  - Update `projectedPairCount` in `pairEnumerator.ts` to use `mOrigin * mTarget * 0.5` when reduced so `PAIR_STORE_BUDGET_BYTES` accurately reflects the $6\times\text{–}26\times$ smaller memory footprint.
- **Verification Gate (`src/core/pdf/orbitPairs.test.ts`):**
  - Compare reduced vs. unreduced (`enumeratePairs`) `computeGofR` AND every analytic column (`qdamp`, `spdiameter`, `sigma`, `occupancy` with shared-site ties, `bIso`, `uAniso`, `positionShift` including multi-site distortion modes & supercell children, `cellLength`, `cellAngle`) across all 7 crystal systems (triclinic $P1$/$P\bar{1}$, monoclinic $P2/c$ `mnwo4`, orthorhombic, tetragonal `rutile`, trigonal/rhombohedral, hexagonal $P6/mmm$, cubic $F\bar{4}3m$ `GaTa4Se8`):
    - Assert the curve and column gates of §4.0, at 30 Å and at 100 Å.
    - Assert full refinements against data with noise converge with identical status and parameter differences $< 10^{-6}\,\text{esd}$. Report the iteration counts; do not assert them equal on noise-free synthetic data, where the last iterations are round-off.
    - Guard tests, each asserting the fallback is taken **and** the result matches the unreduced sum: a site $5\times10^{-4}$ (fractional) off a special position; a `positionShift` axis not fixed by the site symmetry; an unconstrained `uAniso` on a special position; `a` free alone on a cubic model with analytic cell columns on.
    - Assert `pdfSplit.test.ts` (1–6 shards) remains **bit-identical (`Object.is`)** between split and unsplit reduced evaluations!
    - Mutation test: deform `cell.a` alone on a cubic `operations` model and assert the symmetry guard falls back to $P1$ unordered folding without error or accuracy loss.

---

### Commit 8: Outward Uniform-Grid Gaussian Recurrence
- **Files:**
  - [src/core/pdf/forwardModel.ts](../../src/core/pdf/forwardModel.ts)
  - [src/core/pdf/gradients.ts](../../src/core/pdf/gradients.ts)
  - [src/core/pdf/partials.ts](../../src/core/pdf/partials.ts)
- **Implementation:**
  1. The pair loops already place grid point `k` at `r0 + k * step` (the window and `dr` are both cut on that lattice), so the recurrence adds no assumption about the grid. Keep the per-point `Math.exp` loop as a second path a test can select: it is the reference of the gate below, and the path for short windows.
  2. Per pair, decide the path **from whole-grid quantities only**. The block (`kFirst`, `kLast`) may decide which points are stored and nothing else:
     ```ts
     const loAll = Math.max(0, Math.ceil((r - GAUSS_WINDOW * sigma - r0) / step));
     const hiAll = Math.min(n - 1, Math.floor((r + GAUSS_WINDOW * sigma - r0) / step));
     const lo = Math.max(kFirst, loAll); // the integers the present code computes
     const hi = Math.min(kLast, hiAll);
     if (lo > hi) continue;
     const kPeak = Math.round((r - r0) / step); // never clamped
     const recur = kPeak >= loAll && kPeak <= hiAll && hiAll - loAll >= RECURRENCE_MIN_SPAN;
     ```
     `RECURRENCE_MIN_SPAN` is a module constant (start at 8 and measure: the recurrence costs four `Math.exp` a pair, so a short window is cheaper direct). When `!recur`, run the present per-point loop over `[lo, hi]`. This covers a peak centred off the grid's own ends.
  3. When `recur`, anchor at `kPeak` and march outward, storing only inside the block:
     ```ts
     const drc = r0 + kPeak * step - r; // |drc| <= step / 2
     const e0 = Math.exp(-drc * drc * invTwoSig2); // the direct loop's value at kPeak, bit for bit
     const q = Math.exp(-2 * step * step * invTwoSig2);
     if (kPeak >= lo && kPeak <= hi) g[kPeak] = g[kPeak]! + peak * e0;
     if (hi > kPeak) {
       let e = e0;
       let d = Math.exp(-(2 * step * drc + step * step) * invTwoSig2);
       for (let k = kPeak + 1; k <= hi; k++) {
         e *= d;
         d *= q;
         if (k >= lo) g[k] = g[k]! + peak * e;
       }
     }
     if (lo < kPeak) {
       let e = e0;
       let d = Math.exp((2 * step * drc - step * step) * invTwoSig2);
       for (let k = kPeak - 1; k >= lo; k--) {
         e *= d;
         d *= q;
         if (k <= hi) g[k] = g[k]! + peak * e;
       }
     }
     ```
     - **Why this keeps `PdfSplit` bit-identical.** The value at point `k` is the chain of multiplies from `kPeak` to `k`, fixed by `r`, `sigma`, `r0` and `step`. A shard whose block does not hold `kPeak` walks the gap without storing (at most $5\sigma/\text{step}$ multiplies, no `Math.exp`) and arrives at its first point with the bits the unsplit pass has there. `recur` is decided from `loAll` and `hiAll`, which no block enters.
     - **What the draft had, and why not.** The draft sent a shard to `Math.exp` whenever `kPeak` fell outside its block. The unsplit pass reaches those same points by recurrence, and a recurrence value is not the bits of `Math.exp` (in a synthetic test it differed at 99.8 % of points, and every grid point beside a block edge came out different). The split would then depend on the shard count, and a refinement on the machine's core count.
     - **Stability.** `kPeak` is the nearest grid point, so $|\text{drc}| \le \text{step}/2$, both first ratios are $\le 1$ and $0 < q < 1$: the march decays monotonically into each tail.
     - **Round-off.** Per point the recurrence is within about $10^{-12}$ relative of `Math.exp` after 250 steps, in a tail that is $e^{-12.5}$ of the peak. Summed, it is of the size of the present loop's own round-off (§4.0). It is not bit-identical to the present loop, and is not claimed to be.
  4. Mirror it in `gradients.ts` (`computeGofRWithColumns`) and `partials.ts` (`computePartialsGofR`): the same `recur` test, the same chain. In `gradients.ts`, `eWin[k - lo]` takes the chain's `e` and `drWin[k - lo]` stays `r0 + k * step - r`. Then `computeGofRWithColumns(...).g` stays **`Object.is` bit-identical** to `computeGofR`, and the partials sum to it within the tolerance `partials.test.ts` holds today.
- **Verification Gate:**
  - Single peaks in `src/core/pdf/pdf.test.ts`, recurrence against the per-point path: narrow ($\sigma = 10^{-4}\text{ Å}$, which must take the direct path), typical ($\sigma = 0.1\text{ Å}$), and wide ($\sigma = 0.5\text{ Å}, r = 100\text{ Å}$). Assert $\max|\Delta| \le 10^{-12}\cdot\text{peak height}$.
  - Whole curves (`GaTa4Se8`, $Q_{\text{broad}} = 0.015$), at 30 Å and at 100 Å: the curve gate of §4.0.
  - Assert `computeGofRWithColumns(...).g` is `Object.is` bit-identical to `computeGofR(...)`.
  - Assert `pdfSplit.test.ts` passes **bit-identically (`Object.is`)** across 1–6 shards, and add two cases: 16 shards, and a $Q_{\text{broad}}$ wide enough that $5\sigma$ exceeds the narrowest block, so a peak centred two blocks away reaches a block.
  - **Finite-difference noise, an explicit gate of this commit.** `termination.ts` records that a round-off of $1.2\times10^{-12}$ was enough to turn 42 % of a column's FD oracle into artifacts. `pdfAnalyticJacobian.test.ts` must pass with its thresholds untouched (artifact points $< 2$ %), and so must `mpdfGolden.test.ts` and `mn3snMpdfGolden.test.ts`, whose Jacobians are finite differences throughout. Record each column's artifact fraction before and after in the report. If one rises, stop and report: do not move a threshold.

---

## 5. Final End-to-End Acceptance Checklist

Before opening a PR / declaring completion, run and record:

1. **Static & Build Gates:**
   - `npm run typecheck` — 0 errors
   - `npm run lint` — 0 warnings/errors
   - `npm run build` & `npm run build:mcp` — both clean
2. **Automated Test Suite:**
   - `npm test` — all existing and new tests pass (`pdffit2Golden.test.ts`, `mpdfGolden.test.ts`, `mnoGolden.test.ts`, `colocated.test.ts`, `compactPairs.test.ts`, `pdfSplit.test.ts`, `pdfAnalyticJacobian.test.ts`, `partials.test.ts`, `realPdfLongRange.test.ts`, `pdfAgentLoop.test.ts`)
3. **Numerical Equivalence Audit (Record in Report):**
   - Compare refined values, ESDs, $R_w$, status, and iteration count before vs. after on:
     - `GaTa4Se8` demo (1.5–28 Å and synthetic 1.5–100 Å, 2 free and 13 free parameters)
     - `sharedSiteWolframite` mixed-site neutron model (1.5–30 Å and 1.5–100 Å, 17+ free parameters)
     - Hexagonal $P6/mmm$ model (2.4–100 Å, verifying correlation-length `correlationLengthOfFit` output $\xi_c$ matches to all reported digits)
   - Required thresholds: the curve gate of §4.0 ($\max|\Delta G| \le 10^{-12}\cdot\max(\max|G|,\ \text{scale}\cdot 4\pi\rho_0 r_{\max})$; Track 1 alone must be `Object.is` identical), parameter shift $\le 10^{-5}\,\text{esd}$ (with analytic cell) / $\le 10^{-6}\,\text{esd}$ (at fixed FD/analytic mode), identical $R_w$ to all displayed digits.
4. **Wall-Time & UI Responsiveness Benchmark (Record in Report):**
   - Single-core Node & multi-worker Browser timings at $r_{\max} = 25, 50, 75, 100\text{ Å}$, plus main-thread `PerformanceObserver` longest-task duration during and immediately after `Refine`.
5. **Documentation Updates:**
   - Update [docs/REFINEMENT_ENGINE.md](../../docs/REFINEMENT_ENGINE.md) (analytic cell kinds, orbit-reduced pairs, Gaussian recurrence) and [docs/PDF_MPDF_ROADMAP.md](../../docs/PDF_MPDF_ROADMAP.md) (§6 Performance plan), and add a dated engineering report under `docs/reports/`.
