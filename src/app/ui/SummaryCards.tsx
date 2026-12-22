/**
 * Row A: three summary cards (Structure / Data / Instrument, or the page's own
 * third card), each with a load button, an OK status chip, a title line, and a
 * mono meta line. A card with nothing to load (the PDF page's Instrument, the
 * single-crystal Data settings) has no button, and may hold only controls.
 *
 * Compact (a page with its files loaded): the three cards are one strip of
 * 40px segments — label, status dot, title, meta — so the plot and the
 * parameter list get the height. A segment opens its card, every control in
 * it, as a popover over the page below; one at a time, closed by Escape, a
 * click outside or the segment again. Closed cards stay mounted (hidden), so
 * their controls keep their state and the page's tests and agent find them.
 * A file still missing keeps its load button in the strip. Phones keep the
 * full cards, in their sideways-scrolling row.
 */

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { card, color, mono, radius, uppercaseLabel, fz, space } from "@/app/theme";
import { InfoBadge } from "@/app/ui/InfoBadge";
import { useMediaQuery } from "@/app/ui/useMediaQuery";

export interface SummaryCardData {
  readonly label: string;
  /** Optional help text shown in a hover tooltip on a "?" badge by the title. */
  readonly help?: string;
  /** The load button; a card without one (nothing to load) leaves all three out. */
  readonly loadLabel?: string;
  readonly accept?: string;
  readonly onFile?: (file: File) => void;
  /** A second file button left of the load button, reading the same file types
   *  (the Structure card's "Replace CIF…" beside "Add CIF…"). */
  readonly secondaryLoad?: { readonly label: string; readonly title: string; readonly onFile: (file: File) => void };
  readonly chip: string;
  /** Status chip tone: "ok" (green, default) or "warn" (red, e.g. synthetic data). */
  readonly chipTone?: "ok" | "warn";
  /** The title line; empty for a card that holds only controls. */
  readonly title: string;
  readonly meta: string;
  /** The compact strip's meta, in place of `meta`: for a card whose summary is
   *  its controls (the single-crystal Data settings), what they are set to. */
  readonly compactMeta?: string;
  /** One badge per crystallographic phase (multi-phase); removable ones show an ×. */
  readonly phaseBadges?: readonly { id: string; label: string; removable: boolean }[];
  readonly onRemovePhase?: (id: string) => void;
  /** The applied magnetic model as a chip (its k and group) with an × that removes it. */
  readonly magneticBadge?: { readonly label: string; readonly title: string; readonly onRemove: () => void };
  /** A small line under the meta line (the PDF page's "child of …" while a subgroup child is fitted). */
  readonly note?: ReactNode;
  /** Optional interactive control rendered under the meta line (e.g. the
   *  single-crystal X-ray/neutron probe toggle, which the data file can't carry). */
  readonly control?: ReactNode;
  /** Optional control rendered in the header row, immediately left of the load
   *  button (e.g. "Clear structures" beside "Add CIF…"). */
  readonly headerControl?: ReactNode;
  /** Placeholder (nothing loaded): drops the status chip and renders the title
   *  as calm, lighter text so a clean start doesn't feel over-highlighted. */
  readonly muted?: boolean;
  /** Marked for the user's attention (the Instrument card after it switched bank with the data, or on another bank's parameters). */
  readonly highlight?: boolean;
}

/** Phones keep the full cards: three segments side by side don't fit, and the
 *  cards already scroll sideways in one row there (.wb-sources). */
export const STRIP_PHONE_QUERY = "(max-width: 559px)";

export function SummaryCards({ cards, compact = false }: {
  cards: readonly SummaryCardData[];
  /** The files are loaded: show the cards as the compact strip. */
  compact?: boolean;
}): JSX.Element {
  const phone = useMediaQuery(STRIP_PHONE_QUERY);
  if (compact && !phone) return <SourceStrip cards={cards} />;
  return (
    // On a phone the cards are one row that scrolls sideways (.wb-sources in
    // workbench.css), so the plot is not three cards further down the page.
    <div className="wb-autofit wb-sources">
      {cards.map((c) => (
        <SummaryCard key={c.label} data={c} />
      ))}
    </div>
  );
}

/** The compact strip: one segment per card, at most one card open. */
function SourceStrip({ cards }: { cards: readonly SummaryCardData[] }): JSX.Element {
  const [open, setOpen] = useState<string | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const baseId = useId();
  // A card no longer on the page (another page's set) is not open.
  const openLabel = open !== null && cards.some((c) => c.label === open) ? open : null;

  useEffect(() => {
    if (openLabel === null) return;
    const close = (refocus: boolean): void => {
      if (refocus) stripRef.current?.querySelector<HTMLButtonElement>(`[aria-expanded="true"]`)?.focus();
      setOpen(null);
    };
    const onPointer = (e: PointerEvent): void => {
      if (!stripRef.current?.contains(e.target as Node)) close(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") close(true);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [openLabel]);

  // A card the page marks for attention (the Instrument after it followed the
  // data to another bank) opens as it is marked, unless the user is in
  // another card: that one stays, and the segment shows the mark.
  const markedKey = cards.filter((c) => c.highlight).map((c) => c.label).join("\n");
  const wasMarked = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const marked = markedKey === "" ? [] : markedKey.split("\n");
    const newly = marked.find((l) => !wasMarked.current.has(l));
    wasMarked.current = new Set(marked);
    if (newly !== undefined) setOpen((o) => o ?? newly);
  }, [markedKey]);

  return (
    <div ref={stripRef} className="wb-strip" data-testid="source-strip">
      {cards.map((c, i) => (
        <Segment
          key={c.label}
          data={c}
          open={openLabel === c.label}
          popId={`${baseId}-card-${i}`}
          onToggle={() => setOpen((o) => (o === c.label ? null : c.label))}
        />
      ))}
    </div>
  );
}

function Segment({ data, open, popId, onToggle }: { data: SummaryCardData; open: boolean; popId: string; onToggle: () => void }): JSX.Element {
  const muted = !!data.muted;
  const tone = muted || !data.chip ? null : data.chipTone === "warn" ? "warn" : "ok";
  const meta = data.compactMeta ?? data.meta;
  // Nothing loaded yet: loading stays one click, from the strip.
  const inlineLoad = muted && data.onFile && data.loadLabel ? { label: data.loadLabel, onFile: data.onFile } : null;
  return (
    <div
      className="wb-strip-seg"
      data-agent-card={data.label.toLowerCase()}
      {...(open ? { "data-open": "true" } : {})}
      {...(muted ? { "data-muted": "true" } : {})}
      {...(data.highlight ? { "data-highlight": "true" } : {})}
    >
      <button
        type="button"
        className="wb-strip-toggle"
        aria-expanded={open}
        aria-controls={popId}
        // Read as a phrase: the spans' text alone runs together ("Data✓ loadedNOM…").
        aria-label={`${data.label}: ${[data.title, meta].filter(Boolean).join(", ") || "settings"}${tone ? ` (${data.chip})` : ""}`}
        onClick={onToggle}
        // The whole line, for a title or meta the segment cuts short.
        title={[data.title, meta].filter(Boolean).join(" · ") || data.label}
      >
        <span className="wb-strip-label">{data.label}</span>
        {tone && <StatusDot tone={tone} label={data.chip} />}
        {data.title && <span className="wb-strip-title">{data.title}</span>}
        {meta && <span className="wb-strip-meta">{meta}</span>}
        <svg className="wb-strip-chevron" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {inlineLoad && <LoadButton label={inlineLoad.label} accept={data.accept ?? ""} onFile={inlineLoad.onFile} />}
      <div id={popId} className="wb-strip-pop" hidden={!open}>
        <SummaryCard data={data} popover />
      </div>
    </div>
  );
}

/** The card's status chip as a dot; its words (✓ loaded, ⚠ synthetic) are read out and shown on hover. */
function StatusDot({ tone, label }: { tone: "ok" | "warn"; label: string }): JSX.Element {
  return (
    <span className="wb-strip-dot" data-tone={tone} title={label}>
      <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true">
        {tone === "ok"
          ? <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" />
          : <path d="M12 4.5l8.5 15h-17zM12 10.5v4" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />}
      </svg>
      <span className="wb-sr-only">{label}</span>
    </span>
  );
}

/** A card opened from the strip floats over the plot: it needs an edge of its own. */
const POPOVER_SHADOW = "0 10px 30px rgba(25,23,20,0.14), 0 1px 3px rgba(25,23,20,0.08)";

function SummaryCard({ data, popover = false }: { data: SummaryCardData; popover?: boolean }): JSX.Element {
  const badges = data.phaseBadges ?? [];
  // Nothing loaded → skip the status chip entirely; a "none" pill is just noise.
  const showChip = !data.muted && !!data.chip;
  const magnetic = data.magneticBadge;
  const showChipRow = showChip || badges.length > 0 || !!magnetic;
  const chipStyle = data.chipTone === "warn" ? warnChip : okChip;
  // Opened from the strip, the segment is the card the agent points at.
  const marks = popover ? {} : { "data-agent-card": data.label.toLowerCase(), ...(data.highlight ? { "data-highlight": "true" } : {}) };
  const edge: CSSProperties = popover
    ? { boxShadow: data.highlight ? `0 0 0 2px ${color.noteBorder}, ${POPOVER_SHADOW}` : POPOVER_SHADOW }
    : {};
  return (
    <div {...marks} style={{ ...card, padding: space.inset, display: "flex", flexDirection: "column", gap: 7, ...(data.highlight ? highlightCard : {}), ...edge }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={uppercaseLabel}>{data.label}</span>
        {data.help && <InfoBadge text={data.help} />}
        {/* A narrow card puts its buttons on two rows rather than break a label. */}
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", gap: 6 }}>
          {data.headerControl}
          {data.secondaryLoad && (
            <LoadButton label={data.secondaryLoad.label} title={data.secondaryLoad.title} accept={data.accept ?? ""} onFile={data.secondaryLoad.onFile} />
          )}
          {data.onFile && data.loadLabel
            ? <LoadButton label={data.loadLabel} accept={data.accept ?? ""} onFile={data.onFile} />
            // Nothing to load: an empty box of the button's height, so this
            // card's title sits on the same line as its neighbours'.
            : <span aria-hidden className="wb-load-spacer" style={{ ...loadButtonBox, visibility: "hidden" }}>&nbsp;</span>}
        </div>
      </div>
      {showChipRow && (
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          {showChip && <span style={chipStyle}>{data.chip}</span>}
          {badges.map((ph) => (
            <span key={ph.id} style={phaseChip}>
              {ph.label}
              {ph.removable && data.onRemovePhase && (
                <button
                  className="wb-tight wb-chip-x"
                  onClick={() => data.onRemovePhase!(ph.id)}
                  title={`Remove the ${ph.label} phase`}
                  style={{ border: "none", background: "none", cursor: "pointer", color: color.secondary, fontSize: fz.small, lineHeight: 1, padding: 0 }}
                >
                  ×
                </button>
              )}
            </span>
          ))}
          {magnetic && (
            <span data-testid="magnetic-model-chip" style={{ ...phaseChip, borderColor: MAGNETIC_CHIP }} title={magnetic.title}>
              {magnetic.label}
              <button
                className="wb-tight wb-chip-x"
                onClick={magnetic.onRemove}
                title="Remove the magnetic model: its reflection ticks, its contribution to the calculated pattern and its moment rows (undo with History)"
                aria-label="Remove the magnetic model"
                style={{ border: "none", background: "none", cursor: "pointer", color: color.secondary, fontSize: fz.small, lineHeight: 1, padding: 0 }}
              >
                ×
              </button>
            </span>
          )}
        </div>
      )}
      {data.title && <div style={{ fontSize: fz.large, fontWeight: data.muted ? 500 : 640, color: data.muted ? color.secondary : color.ink, lineHeight: 1.3, letterSpacing: data.muted ? 0 : "-0.005em" }}>{data.title}</div>}
      {data.meta && <div style={{ fontSize: fz.small, color: data.muted ? color.faint : color.secondary, fontFamily: mono }}>{data.meta}</div>}
      {data.note}
      {data.control && <div style={{ marginTop: 2 }}>{data.control}</div>}
    </div>
  );
}

/** The magnetic tick row's colour (visualization/reflectionTicks.ts MAGNETIC_COLOR), so the chip reads as that row. */
const MAGNETIC_CHIP = "#c2185b";

const phaseChip: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  fontSize: fz.micro,
  fontFamily: mono,
  padding: "1px 5px 1px 8px",
  borderRadius: radius.pill,
  border: `1px solid ${color.border}`,
  color: color.ink,
};

const loadButtonBox: CSSProperties = {
  border: `1px solid ${color.control}`,
  borderRadius: radius.small,
  padding: "2px 10px",
  fontSize: fz.micro,
  color: color.ink,
  whiteSpace: "nowrap",
};

function LoadButton({ label, title, accept, onFile }: { label: string; title?: string; accept: string; onFile: (f: File) => void }): JSX.Element {
  const [hover, setHover] = useState(false);
  return (
    <label
      className="wb-load"
      {...(title ? { title } : {})}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{ ...loadButtonBox, cursor: "pointer", background: hover ? "#f5f0e7" : "transparent" }}
    >
      {label}
      <input
        type="file"
        accept={accept}
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = "";
        }}
      />
    </label>
  );
}

const okChip: CSSProperties = {
  fontSize: fz.micro,
  padding: "2px 10px",
  borderRadius: radius.pill,
  background: color.okBg,
  border: `1px solid ${color.okBorder}`,
  color: color.okInk,
};

/** Warning tone (red) — e.g. the synthetic-demo-data chip. */
const warnChip: CSSProperties = {
  ...okChip,
  background: color.warnBg,
  border: `1px solid ${color.warnBorder}`,
  color: color.warnInk,
};

/** A card marked for attention: the note palette, as the highlighted rows of the parameter card. */
const highlightCard: CSSProperties = { background: color.noteBg, border: `1px solid ${color.noteBorder}`, boxShadow: `0 0 0 2px ${color.noteBorder}` };
