/**
 * Refinement values kept across a data-bank switch (owner, 2026-11-27): when
 * the page reads another bank of the same multi-bank data file (the Data
 * card's chooser, or the same file loaded again), every refinement row keeps
 * its value and its free, fixed or tied state: the cell, positions, ADPs,
 * occupancies, the microstructure, the corrections, the added phases and the
 * magnetic rows. The instrument follows the bank (app/bankFollow.ts): the rows
 * the instrument owns, the "Instrument / profile" group that followDataBank's
 * switch re-reads from the file (calibration, zero, file profile, peak shape),
 * take the values of the instrument now on the page.
 *
 * Each bank has its own scale and background (owner, 2026-12-01): the Scale
 * and Background groups' rows (values, free, fixed or tied state) and the
 * background's type and number of terms. The bank switched away from is
 * stored with the data file (`rawData.bankScaleBackground`, saved with the
 * file in a project); the bank switched to gets its own stored ones, or, on a
 * first visit, the start the bank loaded onto an empty page gives (the
 * instrument's default background type and count, nothing from the bank
 * left; the scale estimated from its counts). A stored entry is used only
 * on the phases it was stored on; otherwise the bank starts as on a first
 * visit. A new structure (Load CIF, Replace CIF) drops every bank's entry
 * (powderPage.withStructure): every user's file is the phase "loaded", so
 * the ids alone cannot tell the new model from the old.
 *
 * A data file can carry a fit window per bank (`rawData.bankWindows`, saved
 * with the file in a project): a switch to a bank with one sets the page's
 * window to it, in the same History step; a bank without one gets the whole
 * data, as before. Nothing is refined. Pure: the shell calls these.
 */

import type { RefinementParameter } from "@/core/refinement/types";
import type { Session } from "@/app/powderSession";
import { buildPowderSpec } from "@/app/powderSpec";
import { buildSpecFor, keptBindings, keptRows } from "@/app/powderSession";
import { changed, firstVisitBackground, weightingOf, type FitWindow, type PowderPage } from "@/app/powderPage";
import { followDataBank, followStepLabel, loadFollowStepLabel, type BankFollow } from "@/app/bankFollow";
import { parameterGroupOf } from "@/app/ui/parameterGroups";
import { rowsForPhases } from "@/app/multiPhaseSpec";
import type { BankScaleBackground } from "@/core/project/types";

/** The group whose rows follow the instrument, as bankFollow.switchedRows marks them. */
const INSTRUMENT_GROUP = "Instrument / profile";

/** A row the instrument owns: it takes the new bank's instrument values on a switch. */
export function followsInstrument(p: Pick<RefinementParameter, "kind">): boolean {
  return parameterGroupOf(p.kind) === INSTRUMENT_GROUP;
}

/** A row each bank has its own of: the Scale and Background groups (the magnetic scale is a ratio to the nuclear scale and is kept). */
export function ownPerBank(p: Pick<RefinementParameter, "kind">): boolean {
  const group = parameterGroupOf(p.kind);
  return group === "Scale" || group === "Background";
}

/** The page's own scale and background, as a bank's are stored when the page leaves it. */
export function scaleBackgroundOf(s: Session): BankScaleBackground {
  const type = s.powderProfile.backgroundType;
  return {
    ...(type !== undefined ? { backgroundType: type } : {}),
    backgroundTerms: s.backgroundTerms,
    phases: [s.structure, ...s.extraPhases].map((p) => p.id),
    rows: s.powderParams.filter(ownPerBank),
  };
}

/** The scale and background a data file stores for its bank `bank`, or null. */
export function storedScaleBackground(raw: Session["rawData"], bank: number | undefined): BankScaleBackground | null {
  return (bank !== undefined ? raw?.bankScaleBackground?.[String(bank)] : undefined) ?? null;
}

/** A switch between two banks of one data file. */
export interface DataBankSwitch {
  readonly from: number;
  readonly to: number;
}

/**
 * The switch the new data make, or null when they are not another bank of the
 * file on the page: another file, a one-bank file, or the same bank again.
 */
export function dataBankSwitch(before: Session["rawData"], after: Session["rawData"]): DataBankSwitch | null {
  if (!before || !after || before.bank === undefined || after.bank === undefined) return null;
  if (before.text !== after.text || before.bank === after.bank) return null;
  return { from: before.bank, to: after.bank };
}

/** The History step of a switch: "Data bank 4 → 3, bank 3's own scale and background" ("…, background and fit window" when the file stores one for it). */
export function keptStepLabel(s: DataBankSwitch, windowed = false): string {
  return `Data bank ${s.from} → ${s.to}, bank ${s.to}'s own scale${windowed ? ", background and fit window" : " and background"}`;
}

/**
 * The Data card's line after a switch, until the next action: "Bank 3's own
 * scale and background restored; the rest kept from bank 4." (`restored`:
 * stored for the bank; else they start as on a first visit).
 */
export function keptNote(s: DataBankSwitch, windowed = false, restored = false): string {
  const own = restored ? `Bank ${s.to}'s own scale and background restored` : `Bank ${s.to}'s scale and background start fresh`;
  return `${own}${windowed ? `, its fit window set` : ""}; the rest kept from bank ${s.from}.`;
}

/** Rows the page cannot refine: TOF data without a TOF calibration, or GSAS-II's own calc shown with them. */
function viewOnly(s: Session): boolean {
  return !!s.powderOverlay || (s.pattern.xUnit === "tof" && s.powderProfile.shape !== "tof");
}

/**
 * A bank's own scale and background on the page's first visit to it (owner,
 * 2026-12-01): as the bank loaded onto an empty page gives them. The
 * background is the instrument's default type and count (firstVisitBackground),
 * nothing taken from the bank left; the scale is estimated on the bank's
 * counts with that background, from the structure as loaded, with the
 * settings an empty page has (one phase, Lorentz on, the default site ties and
 * isotropic microstrain, no corrections).
 */
function firstVisit(b: Session, after: PowderPage): BankScaleBackground {
  const bg = firstVisitBackground(after.session.pattern, after);
  const spec = buildPowderSpec(b.structure, after.session.pattern, after.instrument, true, bg.terms, { positions: true, adp: true }, "isotropic", undefined, bg.type);
  return { ...(bg.type !== undefined ? { backgroundType: bg.type } : {}), backgroundTerms: bg.terms, phases: [b.structure.id], rows: spec.params.filter(ownPerBank) };
}

/**
 * `after` (the page on the new bank, the instrument already following it)
 * with `before`'s refinement kept: the settings that shape the rows (added
 * phases, Lorentz, site ties, microstrain model, corrections) and every row
 * the instrument does not own, at its value and its free, fixed or tied
 * state, but for the new bank's own scale and background: `own`, stored for
 * it, or else a first visit's (firstVisit: as the bank loaded onto an empty
 * page; an added phase's scale is estimated on the new bank with that
 * background, as adding the phase there would). The instrument's rows are `after`'s.
 * A kept row's starting value (where Reset goes) is the new bank's; the
 * bank's own rows keep their own. A page whose rows are view-only is
 * returned as it is.
 */
export function withRefinementKept(before: PowderPage, after: PowderPage, own: BankScaleBackground | null = null): PowderPage {
  const b = before.session;
  const a = after.session;
  if (viewOnly(a) || viewOnly(b)) return after;
  const bank = own ?? firstVisit(b, after);
  const backgroundType = bank.backgroundType;
  const phases = [b.structure, ...b.extraPhases];
  const spec = buildSpecFor(b.structure, b.extraPhases, a.pattern, after.instrument, b.powderProfile.lorentz ?? true, bank.backgroundTerms, b.siteTies, b.mustrain ?? "isotropic", b.corrections, backgroundType);
  const starting = new Map(spec.params.map((p) => [p.id, p.initialValue]));
  const bankRows = rowsForPhases(bank.rows, bank.phases.map((id) => ({ id })), phases);
  const previous = [...b.powderParams.filter((p) => !followsInstrument(p) && !ownPerBank(p)), ...bankRows];
  const rows = keptRows(spec.params, previous)
    .map((p) => (starting.has(p.id) && !followsInstrument(p) && !ownPerBank(p) ? { ...p, initialValue: starting.get(p.id)! } : p));
  // The corrections are `before`'s, off included: a's own (the asymmetry its instrument load starts with) go.
  const { corrections: _loaded, ...aRest } = a;
  return changed(after, {
    ...aRest,
    extraPhases: b.extraPhases,
    backgroundTerms: bank.backgroundTerms,
    siteTies: b.siteTies,
    ...(b.mustrain !== undefined ? { mustrain: b.mustrain } : {}),
    ...(b.corrections !== undefined ? { corrections: b.corrections } : {}),
    powderParams: rows,
    powderBindings: keptBindings(spec.bindings, b.powderBindings),
    powderProfile: { ...spec.profile, ...(backgroundType ? { backgroundType } : {}), ...weightingOf(b.powderProfile.calculatedWeights) },
  });
}

/** New data landed on the page: the page, its History step's label, and what happened to the instrument and the refinement. */
export interface DataLanding {
  readonly page: PowderPage;
  readonly label: string;
  /** The instrument followed the data's bank (app/bankFollow.ts). */
  readonly follow: BankFollow | null;
  /** Another bank of the same file, the refinement values kept. */
  readonly kept: DataBankSwitch | null;
  /** The fit window the data file stores for the bank switched to (native unit), or null: the whole data, as for any new data. */
  readonly window: FitWindow | null;
  /** On a switch: the bank switched to had its own scale and background stored, now on the page again (else they start fresh). */
  readonly restored: boolean;
  /** On a switch: the Data card's line (keptNote); null otherwise. */
  readonly note: string | null;
}

/** The fit window a data file stores for its bank `bank`, or null. */
export function storedBankWindow(raw: Session["rawData"], bank: number | undefined): FitWindow | null {
  const w = bank !== undefined ? raw?.bankWindows?.[String(bank)] : undefined;
  return w ? { min: w.min, max: w.max } : null;
}

/**
 * `next` (the page with the new data, App.applyPowder's withPattern) as it
 * lands, `before` the page it replaces: the instrument follows the data's
 * bank, and when the data are another bank of the file on the page, by the
 * Data card's chooser ("chooser") or the same file loaded again ("load"),
 * the refinement values are kept, but for the scale and background, the new
 * bank's own (stored with the file, or on a first visit as the bank loaded onto an empty page), in
 * one step "Data bank N → M, bank M's own scale and background"; the bank
 * left has its own stored with the file (`bankScaleBackground`). A stored
 * entry is used only on the same phases it was stored on (the same structure
 * ids, in order): after a new structure, or a phase added or taken out, the
 * bank starts its scale and background as on a first visit, so that no
 * scale is left at an estimate beside a restored background. `dataLabel`: the step of
 * any other load. On a switch the file's stored windows (`bankWindows`) stay
 * with it, and `window` is the one for the new bank, if any.
 */
export function landData(before: PowderPage, next: PowderPage, dataLabel: string, how: "chooser" | "load"): DataLanding {
  const follow = followDataBank(next);
  const onBank = follow ? follow.page : next;
  const asked = dataBankSwitch(before.session.rawData, next.session.rawData);
  const was = before.session.rawData;
  const stored = asked ? storedScaleBackground(was, asked.to) : null;
  const phases = [before.session.structure, ...before.session.extraPhases].map((p) => p.id);
  const own = stored && stored.phases.length === phases.length && stored.phases.every((id, i) => id === phases[i]) ? stored : null;
  const switched = asked ? withRefinementKept(before, onBank, own) : onBank;
  // View-only rows (no TOF calibration) are not kept: nothing to say of them.
  const kept = asked && switched !== onBank ? asked : null;
  const windows = asked ? was?.bankWindows : undefined;
  // The bank left: its own scale and background, stored with the file (a view-only page has none to store).
  const map = kept ? { ...was?.bankScaleBackground, [String(kept.from)]: scaleBackgroundOf(before.session) } : asked ? was?.bankScaleBackground : undefined;
  const raw = switched.session.rawData;
  const page = (windows || map) && raw
    ? changed(switched, { ...switched.session, rawData: { ...raw, ...(windows ? { bankWindows: windows } : {}), ...(map ? { bankScaleBackground: map } : {}) } })
    : switched;
  const window = asked ? storedBankWindow(page.session.rawData, asked.to) : null;
  const restored = kept !== null && own !== null;
  const label = kept ? keptStepLabel(kept, window !== null) : !follow ? dataLabel : how === "chooser" ? followStepLabel(follow.bank, follow.dataBank) : loadFollowStepLabel(dataLabel, follow.bank);
  return { page, label, follow, kept, window, restored, note: kept ? keptNote(kept, window !== null, restored) : null };
}
