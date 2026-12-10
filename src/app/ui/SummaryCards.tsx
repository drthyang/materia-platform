/**
 * Row A: three summary cards (Structure / Data / Instrument, or the page's own
 * third card), each with a load button, an OK status chip, a title line, and a
 * mono meta line. A card with nothing to load (the PDF page's Instrument, the
 * single-crystal Data settings) has no button, and may hold only controls.
 */

import { useState, type CSSProperties, type ReactNode } from "react";
import { card, color, mono, radius, uppercaseLabel, fz, space } from "@/app/theme";
import { InfoBadge } from "@/app/ui/InfoBadge";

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

export function SummaryCards({ cards }: { cards: readonly SummaryCardData[] }): JSX.Element {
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

function SummaryCard({ data }: { data: SummaryCardData }): JSX.Element {
  const badges = data.phaseBadges ?? [];
  // Nothing loaded → skip the status chip entirely; a "none" pill is just noise.
  const showChip = !data.muted && !!data.chip;
  const magnetic = data.magneticBadge;
  const showChipRow = showChip || badges.length > 0 || !!magnetic;
  const chipStyle = data.chipTone === "warn" ? warnChip : okChip;
  return (
    <div data-agent-card={data.label.toLowerCase()} {...(data.highlight ? { "data-highlight": "true" } : {})} style={{ ...card, padding: space.inset, display: "flex", flexDirection: "column", gap: 7, ...(data.highlight ? highlightCard : {}) }}>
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
