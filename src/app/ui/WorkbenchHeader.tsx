/**
 * Top header: brand mark (concentric diffraction rings), title + kicker, version
 * chip, GPU and memory pills, the workflow stepper, and the action buttons
 * (History, Save, Open, Close, Export). Per the design handoff, scaled up as the app's one fixed landmark: a
 * taller bar, a larger mark, a clearer type ramp, and step pills with numbered
 * badges.
 */

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { color, fz, mono, radius, shadow, space } from "@/app/theme";
import type { HistoryBinding } from "@/app/historyBinding";
import { HistoryIcon, HistoryPanel, StepArrow, StepText } from "@/app/ui/HistoryPanel";
import { InfoBadge } from "@/app/ui/InfoBadge";
import { canMeasureAll, formatBytes, memoryShare, memoryTooltip, readMemory, readPageHeap, type MemoryEnv, type MemoryReading } from "@/app/memoryUsage";

/** Display face for the MATERIA wordmark — geometric, loaded in index.html. */
const display = '"Space Grotesk", "IBM Plex Sans", system-ui, sans-serif';

export interface Step {
  readonly label: string;
  /** Greyed and non-clickable — e.g. Magnetic on the PDF page until mPDF, or
   *  both chips before any data is loaded. */
  readonly disabled?: boolean;
  /**
   * This step's content is part of the CURRENT model even though the user is
   * on another step — the Magnetic chip once moments are in the refinement.
   * Lights the chip (accent tint + a dot) without claiming to be the active
   * page, so the nuclear page shows at a glance that the fit is nuclear +
   * magnetic. Nuclear is never marked: it is always in the model, so the mark
   * would carry no information.
   */
  readonly present?: boolean;
  /** Tooltip (shown on the chip). */
  readonly hint?: string;
}

/** One header export button. The active mode supplies its own set, so the
 *  header always acts on the engine actually on screen (powder vs single
 *  crystal) rather than a fixed powder-only trio. */
export interface ExportAction {
  readonly label: string;
  readonly onClick: () => void;
  /** Tooltip: what the file contains. */
  readonly hint?: string;
  /** A "?" after the label with this line (read when the menu opens, so it follows the page's state). */
  readonly help?: () => string;
}

interface Props {
  readonly steps: readonly Step[];
  readonly active: number;
  readonly onStep: (i: number) => void;
  readonly version: string;
  /** Export buttons for the current mode, rendered left-to-right. */
  readonly exports: readonly ExportAction[];
  /**
   * The active TECHNIQUE, set by the kind of data loaded. Both technique chips
   * (Rietveld, PDF) are always visible: null (nothing loaded) shows both
   * neutral; otherwise the active one is lit and the other dimmed. Single
   * crystal appears as a third chip only while active.
   */
  readonly technique?: "rietveld" | "pdf" | "sc" | null;
  /** The Open button: open a saved project file — offered even on the landing, before any data. */
  readonly onOpenProject?: (file: File) => void;
  /** The Save button: save the current session as a project file (absent while nothing is loaded). */
  readonly onSaveProject?: () => void;
  /**
   * The Close button: close the project and return to the landing (absent while
   * nothing is loaded). The shell decides whether to ask first (closeProject.ts).
   */
  readonly onCloseProject?: () => void;
  /**
   * The GPU-acceleration preference and its setter. The badge IS the control
   * (one home for "GPU" in the UI): lit = the WebGPU |F|² kernel is engaged
   * where it applies, off = every fit stays on the exact f64 CPU path. Omitted
   * (e.g. in tests) leaves the badge a read-only capability indicator.
   */
  readonly gpu?: { readonly enabled: boolean; readonly onChange: (on: boolean) => void };
  /**
   * The step history (absent while nothing is loaded): back / forward and a
   * History ▾ menu listing the steps. It lives in the header, not on the page,
   * so the parameter list keeps the whole right column.
   */
  readonly history?: HistoryBinding;
}

/** File-picker filter for project files (any .json is accepted; the reader decides). */
const PROJECT_ACCEPT = ".materia.json,.json,application/json";

export function WorkbenchHeader({ steps, active, onStep, version, exports, technique = null, onOpenProject, onSaveProject, onCloseProject, gpu, history }: Props): JSX.Element {
  return (
    <header className="wb-header" style={headerBar}>
      <div className="wb-header-brand" style={{ display: "flex", alignItems: "center", gap: 13, minWidth: 0 }}>
        <div className="wb-header-mark" style={brandMark}>
          {/* MATERIA monogram: a clean geometric M. */}
          <svg viewBox="0 0 100 100" width={28} height={28} aria-hidden>
            <path d="M18 82 L18 20 L50 58 L82 20 L82 82" fill="none" stroke="#fff" strokeWidth={12} strokeLinejoin="round" strokeLinecap="round" />
          </svg>
        </div>
        <div className="wb-header-meta" style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap", minWidth: 0 }}>
          <div className="wb-header-wordmark" style={{ display: "flex", flexDirection: "column", alignItems: "center", lineHeight: 1.05, minWidth: 0 }}>
            <span className="wb-header-title" style={{ fontFamily: display, fontSize: 21, fontWeight: 600, letterSpacing: "0.14em", color: color.ink, whiteSpace: "nowrap" }}>
              MATERIA
            </span>
            <span className="wb-header-sub" style={{ fontFamily: display, fontSize: 11, fontWeight: 500, letterSpacing: "0.36em", color: color.faint, marginTop: 3, whiteSpace: "nowrap" }}>
              WORKBENCH
            </span>
          </div>
          {/* The meta pills on a two-by-two grid, as tall as the brand mark:
              the build and the GPU on the first row, memory under the build,
              so the memory pill adds no width to the row (from 1440px the
              current step's label needs it), and the two stacked pills share
              their column's width. Where the header has two rows (≤1100px)
              the grid dissolves and the memory pill goes (workbench.css). */}
          <div className="wb-header-pills" style={metaPills}>
            {/* One meta pill, not three: the release state and the version are
                the same fact about this build, so they share a chip instead of
                lining up two boxes in two colours beside the wordmark. The
                version hides itself on a phone (wb-version-chip). */}
            <span className="wb-beta-badge" style={betaBadge} title="MATERIA is in public beta — validate results against established tools before publication">
              beta
              <span className="wb-version-chip" style={betaVersion}>{version}</span>
            </span>
            <GpuBadge {...(gpu ? { control: gpu } : {})} />
            <MemoryBadge />
          </div>
        </div>
      </div>
      <div className="wb-header-divider" style={{ width: 1, alignSelf: "stretch", margin: "4px 0", background: color.border }} />
      <nav className="wb-header-nav" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <FormChips technique={technique} />
        <TechniqueChips technique={technique} />
        <ChipGroup
          chips={steps.map((s, i) => ({
            key: s.label,
            label: s.label,
            active: i === active && !s.disabled,
            dimmed: !!s.disabled || (i !== active && !s.present),
            ...(s.present ? { present: true } : {}),
            ...(s.hint !== undefined ? { hint: s.hint } : {}),
            ...(s.disabled ? {} : { onClick: () => onStep(i) }),
          }))}
        />
      </nav>
      {history && <CurrentStep binding={history} />}
      {/* Positioned: the History popover hangs from this row's right end. */}
      <div className="wb-header-actions" style={{ position: "relative", marginLeft: "auto", display: "flex", gap: 9, flexWrap: "wrap" }}>
        {history && <HistoryMenu binding={history} />}
        {onSaveProject && <SaveButton onSave={onSaveProject} />}
        {onOpenProject && <OpenButton onOpenProject={onOpenProject} />}
        {onCloseProject && <CloseButton onClose={onCloseProject} />}
        {exports.length > 0 && <ExportMenu exports={exports} />}
      </div>
    </header>
  );
}

/**
 * The GPU chip: capability indicator AND the acceleration control. `navigator.gpu`
 * may exist without a usable adapter, so support is confirmed by actually
 * requesting one; without one the chip is dimmed and inert. Where a GPU IS
 * available the chip is a button that turns the WebGPU |F|² kernel on or off —
 * on by default for single-phase constant-wavelength powder fits, and off for
 * anyone who wants the exact f64 CPU path. The kernel's |F|² is single
 * precision (≤5e-7 relative); a time-of-flight fit never takes it
 * (workers/gpuScope.ts). The per-refinement status line
 * still reports whether a given fit actually used it ("· GPU |F|²").
 */
function GpuBadge({ control }: { readonly control?: { readonly enabled: boolean; readonly onChange: (on: boolean) => void } }): JSX.Element {
  const [supported, setSupported] = useState<boolean>(
    () => typeof navigator !== "undefined" && !!(navigator as Navigator & { gpu?: unknown }).gpu,
  );
  useEffect(() => {
    let cancelled = false;
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    if (!gpu) {
      setSupported(false);
      return;
    }
    gpu.requestAdapter().then(
      (adapter) => !cancelled && setSupported(!!adapter),
      () => !cancelled && setSupported(false),
    );
    return () => {
      cancelled = true;
    };
  }, []);
  const on = supported && (control?.enabled ?? true);
  const bolt = (
    <svg width={8} height={11} viewBox="0 0 8 11" aria-hidden style={{ display: "block" }}>
      <path d="M4.7 0 0 6.4h2.7L2.1 11 8 4.2H4.8z" fill="currentColor" />
    </svg>
  );
  if (!supported || !control) {
    return (
      <span
        className="wb-gpu-badge"
        style={{ ...gpuBadgeBase, ...(on ? gpuBadgeOn : gpuBadgeOff) }}
        title={
          supported
            ? "GPU acceleration available — single-phase constant-wavelength powder refinement runs structure factors on the WebGPU kernel (single precision); time-of-flight fits run on the CPU."
            : "GPU acceleration unavailable in this browser — refinement runs on the CPU."
        }
      >
        {bolt}
        GPU
      </span>
    );
  }
  return (
    <button
      type="button"
      className="wb-gpu-badge"
      aria-pressed={on}
      onClick={() => control.onChange(!control.enabled)}
      style={{ ...gpuBadgeBase, ...(on ? gpuBadgeOn : gpuBadgeOff), cursor: "pointer" }}
      title={
        on
          ? "GPU acceleration ON — single-phase constant-wavelength powder refinement takes its structure factors from the WebGPU kernel (single precision: its B and esds are less exact than the CPU path's). Time-of-flight fits run on the CPU. Click to refine everything on the exact f64 CPU path."
          : "GPU acceleration OFF — every refinement runs on the exact f64 CPU path. Click to use the WebGPU |F|² kernel where it applies."
      }
    >
      {bolt}
      {on ? "GPU" : "GPU off"}
    </button>
  );
}

/** How long the memory pill waits after one reading before asking for the next. */
const MEMORY_PERIOD_MS = 2000;

/** The browser's own memory sources (memoryUsage.ts reads them). `globalThis`, so a server render finds none. */
function browserMemoryEnv(): MemoryEnv {
  return {
    crossOriginIsolated: globalThis.crossOriginIsolated === true,
    ...(typeof performance !== "undefined" ? { performance: performance as unknown as NonNullable<MemoryEnv["performance"]> } : {}),
    ...(typeof navigator !== "undefined" ? { navigator: navigator as unknown as NonNullable<MemoryEnv["navigator"]> } : {}),
  };
}

/**
 * The latest memory reading, asked for again {@link MEMORY_PERIOD_MS} after each
 * answer, and not while the tab is hidden. It opens on the page's heap, which is
 * read at once; the page-and-workers measurement replaces it when it comes (it
 * waits for a garbage collection) and is asked for until the browser refuses it.
 */
function useMemoryReading(): MemoryReading | null {
  const [reading, setReading] = useState<MemoryReading | null>(() => {
    const env = browserMemoryEnv();
    return readPageHeap(env, canMeasureAll(env));
  });
  useEffect(() => {
    const env = browserMemoryEnv();
    let all = canMeasureAll(env);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async (): Promise<void> => {
      if (!document.hidden) {
        const r = await readMemory(env, all);
        if (stopped) return;
        if (r?.scope === "page") all = false;
        if (r) setReading(r);
      }
      timer = setTimeout(() => void tick(), MEMORY_PERIOD_MS);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);
  return reading;
}

/** The memory pill, live; nothing in a browser that reports no memory (Safari, Firefox). */
function MemoryBadge(): JSX.Element | null {
  const reading = useMemoryReading();
  return reading ? <MemoryPill reading={reading} /> : null;
}

/**
 * The memory pill for one reading: a small bar (the share of the device's memory
 * the browser reports) and the figure. The tooltip says what the figure counts;
 * a reading of the page's heap alone says "page" after the figure. Past half the
 * device's memory the bar turns orange, past three quarters the pill turns red.
 */
export function MemoryPill({ reading }: { readonly reading: MemoryReading }): JSX.Element {
  const share = memoryShare(reading);
  const critical = share?.level === "critical";
  const fill = critical ? color.warnInk : share?.level === "high" ? color.flag : color.secondary;
  return (
    <span className="wb-memory-badge" style={{ ...memoryBadge, ...(critical ? memoryBadgeCritical : {}) }} title={memoryTooltip(reading)}>
      {share && (
        <span aria-hidden style={memoryTrack}>
          <span style={{ ...memoryFill, width: `max(2px, ${(share.fraction * 100).toFixed(1)}%)`, background: fill }} />
        </span>
      )}
      {formatBytes(reading.bytes)}
      {reading.scope === "page" && <span style={betaVersion}>page</span>}
    </span>
  );
}

/*
 * The header nav is six chips in three groups — sample form (Powder | Crystal),
 * technique (Rietveld | PDF) and refinement target (Nuclear | Magnetic) — so
 * "what am I fitting, and in which space" is one glance. The first two only
 * REPORT what the loaded data is, so they render as quiet segmented controls
 * ({@link ChipVariant}); only the step group, the one you click, carries the
 * accent. Nothing loaded → all neutral; once data picks the direction, the
 * selected chip in each group lifts and the others dim.
 */
/**
 * How a chip group carries its weight. The header holds three groups, and they
 * are not equal: the step chips are the navigation (you click them), while the
 * sample-form and technique chips only report what the data is. Painting all
 * three in accent blue put four saturated blocks across the bar — the brand
 * mark included — and flattened that difference. "nav" keeps the accent fill;
 * "indicator" is a quiet segmented control (a raised white segment on a warm
 * track), legible at a glance but never competing with the thing you act on.
 */
type ChipVariant = "nav" | "indicator";

interface Chip {
  readonly key: string;
  readonly label: string;
  readonly active: boolean;
  readonly dimmed: boolean;
  /** In the model but not the open page — lit, not selected (see {@link Step}). */
  readonly present?: boolean;
  readonly hint?: string;
  /** Present = clickable (the Nuclear/Magnetic chips navigate); absent = indicator only. */
  readonly onClick?: () => void;
}

function ChipGroup({ chips, variant = "nav", className }: { chips: readonly Chip[]; variant?: ChipVariant; className?: string }): JSX.Element {
  const indicator = variant === "indicator";
  return (
    <span
      className={className}
      style={{
        display: "inline-flex",
        alignItems: "center",
        // The indicator track is inset by 2px so its selected segment reads as
        // a tile floating on the track rather than a slab filling the pill.
        gap: indicator ? 2 : 0,
        padding: indicator ? 2 : 0,
        border: `1px solid ${indicator ? color.subtle : color.control}`,
        background: indicator ? color.chipBg : "transparent",
        borderRadius: radius.pill,
        overflow: "hidden",
      }}
    >
      {chips.map((c) => <GroupChip key={c.key} chip={c} variant={variant} />)}
    </span>
  );
}

function GroupChip({ chip, variant = "nav" }: { chip: Chip; variant?: ChipVariant }): JSX.Element {
  const [rawHover, setHover] = useState(false);
  const hover = rawHover && chip.onClick !== undefined && !chip.active;
  const indicator = variant === "indicator";
  // Lit but not selected: the accent tint of hover, made permanent, plus a dot
  // so the state reads as "in the model" rather than "the cursor is here".
  const lit = !!chip.present && !chip.active;
  const background = chip.active
    ? indicator ? color.surface : color.primary
    : lit || hover ? color.primaryTintBg : "transparent";
  const ink = chip.active
    ? indicator ? color.ink : "#fff"
    : lit || hover ? color.primary : chip.dimmed ? (indicator ? color.faint : color.faintest) : color.secondary;
  const style: CSSProperties = {
    fontFamily: mono,
    fontSize: indicator ? 10.5 : 11,
    fontWeight: 600,
    letterSpacing: "0.07em",
    textTransform: "uppercase",
    padding: indicator ? "4px 11px" : "7px 14px",
    whiteSpace: "nowrap",
    border: "none",
    borderRadius: indicator ? radius.pill : 0,
    background,
    color: ink,
    ...(indicator && chip.active ? { boxShadow: "0 1px 2px rgba(25,23,20,0.10)" } : {}),
    cursor: chip.onClick && !chip.active ? "pointer" : "default",
    transition: "color 160ms, background 160ms",
  };
  const shared = {
    title: chip.hint,
    style,
    onMouseEnter: () => setHover(true),
    onMouseLeave: () => setHover(false),
  };
  const content = (
    <>
      {lit && <span aria-hidden style={presentDot} />}
      {chip.label}
    </>
  );
  return chip.onClick
    ? <button className="wb-header-step" {...shared} onClick={chip.onClick}>{content}</button>
    : <span className={indicator ? "wb-header-indicator" : "wb-header-step"} {...shared}>{content}</span>;
}

/** The "in the model" marker on a lit (present, not active) chip: a small
 *  accent dot with a soft halo, so it reads as a status light on the tint
 *  rather than a stray bullet glued to the label. */
const presentDot: CSSProperties = {
  display: "inline-block",
  width: 4.5,
  height: 4.5,
  borderRadius: "50%",
  background: color.primary,
  boxShadow: `0 0 0 2.5px ${color.primaryTintBorder}66`,
  marginRight: 7,
  verticalAlign: "middle",
};

/** Sample form: Powder (Bragg profile or total scattering) vs Single crystal (F²). */
function FormChips({ technique }: { technique: "rietveld" | "pdf" | "sc" | null }): JSX.Element {
  const form = technique === null ? null : technique === "sc" ? "sc" : "powder";
  const chips = [
    { id: "powder", label: "Powder", hint: "Powder sample — Bragg profile (Rietveld) or total-scattering (PDF) data" },
    { id: "sc", label: "Crystal", hint: "Single-crystal sample — integrated-intensity F² reflection data (.hkl/.fcf/.int)" },
  ] as const;
  return (
    <ChipGroup
      variant="indicator"
      className="wb-chips-form"
      chips={chips.map((c) => ({
        key: c.id,
        label: c.label,
        active: form === c.id,
        dimmed: form !== null && form !== c.id,
        hint: c.hint,
      }))}
    />
  );
}

/** Refinement space for powder data: Rietveld (reciprocal) vs PDF (real).
 *  Single-crystal F² is neither, so both dim while a reflection list drives. */
function TechniqueChips({ technique }: { technique: "rietveld" | "pdf" | "sc" | null }): JSX.Element {
  const chips = [
    { id: "rietveld", label: "Rietveld", hint: "Reciprocal-space powder profile refinement — load Bragg powder data (or the Mn₃Ga demo)" },
    { id: "pdf", label: "PDF", hint: "Real-space G(r) refinement — load a reduced total-scattering file (.gr/.sq/.fq, or the GaTa4Se8 demo)" },
  ] as const;
  return (
    <ChipGroup
      variant="indicator"
      chips={chips.map((c) => ({
        key: c.id,
        label: c.label,
        active: technique === c.id,
        dimmed: technique !== null && technique !== c.id,
        hint: c.hint,
      }))}
    />
  );
}

/**
 * The current step, in the list's own words (StepText), just left of the back /
 * forward arrows: where a back / forward (the arrows or ⌘Z / ⇧⌘Z) or a new
 * step left you. Its slot takes the header row's free space without ever
 * wrapping the row, and the label hides where that space is too narrow to
 * read, and below 1180px with the arrows (`wb-step-slot`, workbench.css).
 */
function CurrentStep({ binding }: { binding: HistoryBinding }): JSX.Element | null {
  const step = binding.history?.steps.find((s) => s.id === binding.history?.current);
  if (!step) return null;
  return (
    <div className="wb-step-slot">
      {/* Keyed on the step, so each new current step slides in. */}
      <span key={step.id} className="wb-step-current" style={currentChip} role="status" title={[step.name, step.label].filter(Boolean).join(" ")}>
        <StepText step={step} current />
      </span>
    </div>
  );
}

/**
 * Back / forward and "History ▾". The popover anchors to the actions row (the
 * wrapper below is not positioned), so its right edge sits on the page's
 * content edge, in line with the cards under it. It stays open while you click
 * through steps, so you can compare them on the plot; a click outside or Esc
 * closes it.
 */
function HistoryMenu({ binding }: { binding: HistoryBinding }): JSX.Element {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const n = binding.history?.steps.length ?? 0;
  return (
    // display: contents — the three controls are items of the actions row, so
    // they share its gap; the div stays in the DOM for the outside-click test.
    <div ref={ref} style={{ display: "contents" }}>
      <span className="wb-history-nav" style={navPair}>
        <NavButton onClick={binding.back} title="Back one step (⌘Z / Ctrl+Z)"><StepArrow dir="back" /></NavButton>
        <NavButton onClick={binding.forward} title="Forward one step (⇧⌘Z / Ctrl+Shift+Z)" divider><StepArrow dir="forward" /></NavButton>
      </span>
      <ActionButton onClick={() => setOpen((o) => !o)} active={open} ariaLabel="History" title={`History: ${n} step${n === 1 ? "" : "s"} — every refinement, load and model change. Click a step to go back to it.`}>
        {/* On a tablet in landscape the label gives way to the icon (workbench.css). */}
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <HistoryIcon className="wb-history-icon" />
          <span className="wb-history-label">History</span>
          ▾
        </span>
      </ActionButton>
      {open && (
        <div className="wb-history-popover" style={historyPopover}>
          <HistoryPanel binding={binding} />
        </div>
      )}
    </div>
  );
}

/** One half of the back / forward pair: an icon button, stretched to the menu buttons' height. */
function NavButton({ children, onClick, title, divider }: { children: React.ReactNode; onClick: (() => void) | undefined; title: string; divider?: boolean }): JSX.Element {
  const [hover, setHover] = useState(false);
  const enabled = onClick !== undefined;
  const lit = hover && enabled;
  return (
    <button
      type="button"
      className="wb-header-action"
      disabled={!enabled}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      title={title}
      aria-label={title}
      style={{
        border: "none",
        ...(divider ? { borderLeft: `1px solid ${color.control}` } : {}),
        background: lit ? color.primaryTintBg : "transparent",
        color: !enabled ? color.faintest : lit ? color.primary : color.ink,
        display: "flex",
        alignItems: "center",
        padding: "0 12px",
        cursor: enabled ? "pointer" : "default",
        transition: "color 120ms, background 120ms",
      }}
    >
      {children}
    </button>
  );
}

/**
 * Save, Open and Close: three buttons of their own beside History / Export, not
 * a menu. Saving and reopening the session is the session-level counterpart of
 * the per-mode exports (see workbenchEngine.ts), and was folded into a
 * "Project ▾" menu that held nothing else. Their words are short, so they stay
 * words at every width the header holds (phones included); the accessible names
 * are the full "Save project" / "Open project" / "Close project".
 */
function SaveButton({ onSave }: { onSave: () => void }): JSX.Element {
  return (
    <ActionButton
      onClick={onSave}
      className="wb-header-file"
      ariaLabel="Save project"
      title="Save project — downloads the session (data, model, step history) as a .materia.json file"
    >
      Save
    </ActionButton>
  );
}

/**
 * Open a saved project: a button that opens the file picker through a hidden
 * input (visually hidden, not display: none, which some touch browsers will not
 * open from a script). The picker takes any .json; the reader decides whether
 * it is a project.
 */
function OpenButton({ onOpenProject }: { onOpenProject: (file: File) => void }): JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <ActionButton
        onClick={() => input.current?.click()}
        className="wb-header-file"
        ariaLabel="Open project"
        title="Open project — opens a saved .materia.json on the page it was saved from"
      >
        Open
      </ActionButton>
      <input
        ref={input}
        type="file"
        accept={PROJECT_ACCEPT}
        tabIndex={-1}
        aria-hidden
        style={visuallyHidden}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onOpenProject(f);
          e.target.value = "";
        }}
      />
    </>
  );
}

/**
 * Close the project and go back to the landing. The shell asks first when the
 * project has changes since its last Save, Open or demo load.
 */
function CloseButton({ onClose }: { onClose: () => void }): JSX.Element {
  return (
    <ActionButton
      onClick={onClose}
      className="wb-header-file"
      ariaLabel="Close project"
      title="Close project — returns to the start page; asks first if there are changes not yet saved to a .materia.json file"
    >
      Close
    </ActionButton>
  );
}

/** A file picker input kept out of sight and out of the layout, but in the page. */
const visuallyHidden: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  border: 0,
  opacity: 0,
  pointerEvents: "none",
};

function ActionButton({ children, onClick, active, title, ariaLabel, className }: { children: React.ReactNode; onClick: () => void; active?: boolean; title?: string; ariaLabel?: string; className?: string }): JSX.Element {
  const [hover, setHover] = useState(false);
  const lit = hover || active;
  return (
    <button
      className={className ? `wb-header-action ${className}` : "wb-header-action"}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      {...(title ? { title } : {})}
      {...(ariaLabel ? { "aria-label": ariaLabel } : {})}
      style={{
        border: `1px solid ${lit ? color.primaryTintBorder : color.control}`,
        background: lit ? color.primaryTintBg : color.surface,
        color: lit ? color.primary : color.ink,
        borderRadius: radius.button,
        padding: "8px 16px",
        fontSize: 13,
        fontWeight: 550,
        cursor: "pointer",
        transition: "border-color 120ms, color 120ms, background 120ms",
      }}
    >
      {children}
    </button>
  );
}

/** A single "Export ▾" button that opens a menu of the mode's export actions —
 *  keeps the header uncluttered as the export set grows. */
function ExportMenu({ exports }: { exports: readonly ExportAction[] }): JSX.Element {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <ActionButton onClick={() => setOpen((o) => !o)} active={open}>Export ▾</ActionButton>
      {open && (
        <div style={menu}>
          {exports.map((e) => (
            <MenuItem key={e.label} onClick={() => { setOpen(false); e.onClick(); }} {...(e.hint ? { title: e.hint } : {})}>
              {e.help ? <>{e.label}<span style={{ marginLeft: 6 }} onClick={(ev) => ev.stopPropagation()}><InfoBadge text={e.help()} align="right" width={280} /></span></> : e.label}
            </MenuItem>
          ))}
        </div>
      )}
    </div>
  );
}

function MenuItem({ children, onClick, title }: { children: React.ReactNode; onClick: () => void; title?: string }): JSX.Element {
  const [hover, setHover] = useState(false);
  return (
    <button onClick={onClick} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} style={menuItem(hover)} {...(title ? { title } : {})}>
      {children}
    </button>
  );
}

const menuItem = (hover: boolean): CSSProperties => ({
  display: "block",
  width: "100%",
  textAlign: "left",
  whiteSpace: "nowrap",
  border: "none",
  background: hover ? color.primaryTintBg : "transparent",
  color: hover ? color.primary : color.ink,
  padding: "8px 14px",
  fontSize: 13,
  fontWeight: 500,
  cursor: "pointer",
});

const menu: CSSProperties = {
  position: "absolute",
  top: "calc(100% + 6px)",
  right: 0,
  zIndex: 40,
  minWidth: 180,
  padding: "5px 0",
  background: color.surface,
  border: `1px solid ${color.border}`,
  borderRadius: radius.button,
  boxShadow: "0 10px 28px rgba(25,23,20,0.14)",
};

/** Back / forward: two icon buttons in one outlined pill, the menu buttons' height. */
const navPair: CSSProperties = {
  display: "inline-flex",
  border: `1px solid ${color.control}`,
  borderRadius: radius.button,
  background: color.surface,
  overflow: "hidden",
};

/**
 * The current step's label: at the right end of its slot, 8px from the arrows,
 * up to 320px and cut with an ellipsis when the slot is narrower. It slides in
 * with the `wb-step-current` animation (workbench.css).
 */
const currentChip: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 7,
  minWidth: 0,
  maxWidth: 320,
  marginRight: 8,
  padding: "5px 10px",
  fontSize: fz.small,
  lineHeight: 1.25,
  whiteSpace: "nowrap",
  color: color.ink,
  background: color.surface,
  border: `1px solid ${color.border}`,
  borderRadius: radius.button,
  boxShadow: "0 4px 14px rgba(25,23,20,0.10)",
};

/**
 * The History popover: the menu's look, wider, and as tall as the steps need up
 * to a cap — the list scrolls inside (HistoryPanel). Right-aligned to the actions
 * row's end, which is the content edge; never wider than the content column.
 */
const historyPopover: CSSProperties = {
  ...menu,
  padding: 0,
  width: "min(440px, calc(100vw / var(--ui-zoom) - 2 * (var(--wb-pad) + var(--wb-safe-x))))",
  maxHeight: "min(640px, calc(75vh / var(--ui-zoom)))",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
};

const headerBar: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 22,
  padding: `15px ${space.edge}`,
  borderBottom: `1px solid ${color.border}`,
  background: color.raised,
  boxShadow: shadow.header,
  flexWrap: "wrap",
};

const brandMark: CSSProperties = {
  width: 44,
  height: 44,
  borderRadius: 12,
  background: `linear-gradient(150deg, ${color.primary} 12%, ${color.primaryHover} 88%)`,
  boxShadow: shadow.brand,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
};


/**
 * The meta pills beside the wordmark (release + build, GPU). They share one
 * geometry — same height, radius, type scale and optical padding — so they read
 * as one quiet cluster rather than three unrelated boxes.
 */
const metaPill: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  height: 20,
  fontFamily: mono,
  fontSize: 10,
  fontWeight: 600,
  letterSpacing: "0.09em",
  textTransform: "uppercase",
  borderRadius: radius.pill,
  padding: "0 8px",
  whiteSpace: "nowrap",
};

/**
 * The meta pills' grid: two columns, filled row by row (build, GPU, then
 * memory under the build). A grid column is as wide as its widest pill and
 * stretches the others to it, so the build and memory pills match.
 */
const metaPills: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "auto auto",
  columnGap: 9,
  rowGap: 4,
  alignItems: "center",
  justifyItems: "stretch",
};

const betaBadge: CSSProperties = {
  ...metaPill,
  // Centred when the memory pill under it is the wider of the two.
  justifyContent: "center",
  color: color.noteInk,
  background: color.noteBg,
  border: `1px solid ${color.noteBorder}`,
};

/** The build number inside the beta pill: same chip, lighter voice. */
const betaVersion: CSSProperties = {
  fontWeight: 500,
  letterSpacing: "0.04em",
  textTransform: "none",
  opacity: 0.72,
};

const gpuBadgeBase: CSSProperties = {
  ...metaPill,
  gap: 4,
  padding: "0 8px 0 7px",
  cursor: "default",
  // The control variant renders as a <button>: drop the user agent's button box
  // so it stays the same chip as the read-only variant (metaPill already fixes
  // the type ramp, which overrides the UA font).
  appearance: "none",
  margin: 0,
  transition: "opacity 160ms, color 160ms, background 160ms",
};

const gpuBadgeOn: CSSProperties = {
  color: color.primary,
  background: color.primaryTintBg,
  border: `1px solid ${color.primaryTintBorder}`,
};

const gpuBadgeOff: CSSProperties = {
  color: color.faint,
  background: color.chipBg,
  border: `1px solid ${color.border}`,
  opacity: 0.5,
};

/** The memory pill: the meta pills' geometry in the quiet indicator colours, so it reports without competing. */
const memoryBadge: CSSProperties = {
  ...metaPill,
  gap: 6,
  color: color.secondary,
  background: color.chipBg,
  border: `1px solid ${color.border}`,
  cursor: "default",
};

const memoryBadgeCritical: CSSProperties = {
  color: color.warnInk,
  background: color.warnBg,
  border: `1px solid ${color.warnBorder}`,
};

/** The bar takes whatever width the pill has past its figure (at least 24px), so it fills the build pill's width. */
const memoryTrack: CSSProperties = {
  position: "relative",
  flex: "1 0 24px",
  minWidth: 24,
  height: 4,
  borderRadius: 2,
  background: color.control,
  overflow: "hidden",
  flexShrink: 0,
};

const memoryFill: CSSProperties = {
  position: "absolute",
  left: 0,
  top: 0,
  bottom: 0,
  borderRadius: 2,
  transition: "width 400ms ease, background 160ms",
};
