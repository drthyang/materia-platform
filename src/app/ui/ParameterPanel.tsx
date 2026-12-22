/**
 * Powder-parameter panel, rebuilt to the design handoff spec: collapsible
 * parameter groups (caret + free-count + per-group "all" checkbox), rows with a
 * numeric input / esd / free-fixed-calib status pill and a blue left accent when
 * free. Reset lives in the panel header; the action bar pairs the primary Refine
 * with its multi-start alternative (Prefit / Escape min) and the
 * magnetic-analysis handoff, over one collapsible result section (status,
 * diagnostics, cycle history). Driven by the real refinement params.
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { RefinementParameter, RefinementResult } from "@/core/refinement/types";
import { card, color, mono, secondaryButton, space, uppercaseLabel } from "@/app/theme";
import { InfoBadge } from "@/app/ui/InfoBadge";
import { atomMoveReading } from "@/core/diagnostics/atomMoveReading";
import { resolveTies } from "@/core/refinement/constraints";
import { GROUP_ORDER, isLocked, openOnLoad, parameterGroupOf } from "@/app/ui/parameterGroups";
import { PanelRunButtons, RUN_BAR_QUERY, RunBar, type RunActionsProps } from "@/app/ui/RunActions";
import { useMediaQuery } from "@/app/ui/useMediaQuery";

interface Props {
  readonly params: readonly RefinementParameter[];
  readonly esd?: Readonly<Record<string, number>> | undefined;
  readonly onChange: (id: string, patch: Partial<RefinementParameter>) => void;
  readonly onRefine: () => void;
  /** Multi-start refine — perturbed restarts to reach the global minimum. */
  readonly onThorough?: () => void;
  /**
   * Which face `onThorough` wears: "prefit" from a cold start (broad search,
   * shown before any fit exists) or "escape" once a fit is in hand (light
   * nudge out of a stalled minimum). Same engine, different tuning.
   */
  readonly thoroughMode?: "prefit" | "escape";
  /**
   * Override for the cold-start ("prefit") tooltip. The default text describes
   * the powder engine's Le Bail cell pre-fit stage; an engine whose multi-start
   * has no such stage (PDF — Le Bail extracts Bragg intensities, which a
   * real-space G(r) doesn't have) must supply its own accurate description.
   */
  readonly prefitTitle?: string;
  /** Abort a running refinement; a Cancel button appears while `busy`. */
  readonly onCancel?: () => void;
  readonly onReset: () => void;
  /** Hand the refined structure to the magnetic symmetry analysis page (powder). */
  readonly onMagnetic?: () => void;
  readonly busy: boolean;
  readonly result: RefinementResult | null;
  readonly disabled?: boolean;
  /** Why the run actions cannot start now (runLock.ts); the rows stay editable. */
  readonly blockedReason?: string | null;
  /** Panel header label; defaults to "Powder parameters". */
  readonly title?: string;
  /** Extra footer buttons (e.g. single-crystal "Refine free" / "Export CIF"). */
  readonly extraActions?: ReactNode;
  /**
   * Per-group model controls (keyed by group name, e.g. "Background",
   * "ADPs (thermal)", "Microstructure"). Rendered as a strip under the group
   * header when the group is expanded — where the parameters they govern live.
   */
  readonly groupControls?: Partial<Record<string, ReactNode>> | undefined;
  /**
   * Per-group explanatory prose (keyed by group name). Shown as a quiet "?"
   * InfoBadge next to the group name — reveal-on-hover, so the physics stays off
   * the resting layout instead of crowding every row. For descriptions, not
   * controls (those go in `groupControls`).
   */
  readonly groupInfo?: Partial<Record<string, ReactNode>> | undefined;
  /**
   * Framework-level controls that switch the parameter set ITSELF (e.g. the
   * atomic ↔ irrep-mode position parameterization). Rendered as a strip
   * directly under the action bar — always visible, panel-wide — because such a
   * switch reshapes the whole refinement, unlike the per-group `groupControls`.
   */
  readonly frameworkControls?: ReactNode;
  /**
   * A notice the page puts over the parameter list, always visible while it
   * has something to say (the powder page's B-at-0 proposals, ZeroAdpNotice).
   */
  readonly notice?: ReactNode;
  /** Warnings about the rows as they stand (a shared site's last occupancy outside [0, 1]), shown above the result; one with `details`, behind "?". */
  readonly warnings?: readonly (string | { readonly text: string; readonly details: string })[];
  /**
   * A group to bring into view (the Validation view's "Open …" actions): each
   * new token opens the group, scrolls it into view and marks it for a moment.
   * Nothing is freed or changed: the rows are the user's to set.
   */
  readonly reveal?: { readonly group: string; readonly token: number } | null;
  /**
   * Whether the page shows this panel (default true). A page kept mounted but
   * hidden (another step, another technique) passes false: on a phone the run
   * actions sit in a bar outside the page (RunBar), which would otherwise
   * stay on screen over the page that is open.
   */
  readonly shown?: boolean;
  /**
   * Rows marked for the user's attention, with the line that says why (the
   * powder page's instrument rows after the instrument switched bank with the
   * data): the line over the list, the rows in the note palette, their group
   * opened. The page clears it at the next action.
   */
  readonly highlight?: { readonly note: string; readonly rows: ReadonlySet<string> } | null;
}

export function ParameterPanel({ params, esd, onChange, onRefine, onThorough, thoroughMode = "prefit", prefitTitle, onCancel, onReset, onMagnetic, busy, result, disabled, blockedReason, title, extraActions, groupControls, groupInfo, frameworkControls, notice, warnings, reveal, shown = true, highlight = null }: Props): JSX.Element {
  // On a phone Prefit / Refine / Cancel leave the action bar for the fixed bar at the screen's bottom.
  const phone = useMediaQuery(RUN_BAR_QUERY);
  const run: RunActionsProps = { onRefine, onThorough, thoroughMode, prefitTitle, onCancel, busy, disabled, blockedReason };
  const groups = useMemo(() => {
    const byGroup = new Map<string, RefinementParameter[]>();
    for (const p of params) {
      const g = parameterGroupOf(p.kind);
      (byGroup.get(g) ?? byGroup.set(g, []).get(g)!).push(p);
    }
    // Groups outside GROUP_ORDER still render (after it) — a new group must
    // never make its rows silently invisible.
    const names = [...GROUP_ORDER.filter((g) => byGroup.has(g)), ...[...byGroup.keys()].filter((g) => !GROUP_ORDER.includes(g))];
    return names.map((g) => ({ name: g, rows: byGroup.get(g)! }));
  }, [params]);

  // A parameter set opens with its groups that have free rows expanded (the
  // values and esds being refined are on screen); the rest start collapsed.
  // A new set (another load, an activated child) opens its groups with free
  // rows the same way; groups the user opened or closed keep that state.
  const [open, setOpen] = useState<Record<string, boolean>>(() => openOnLoad(params));
  const loadKey = params.map((p) => p.id).join("\u0000");
  const [openedFor, setOpenedFor] = useState(loadKey);
  if (openedFor !== loadKey) {
    setOpenedFor(loadKey);
    setOpen((o) => openOnLoad(params, o));
  }
  // The groups of highlighted rows open, so the rows are seen.
  const [highlightOpened, setHighlightOpened] = useState<typeof highlight>(null);
  if (highlight !== highlightOpened) {
    setHighlightOpened(highlight);
    if (highlight) {
      const groupsOf = new Set(params.filter((p) => highlight.rows.has(p.id)).map((p) => parameterGroupOf(p.kind)));
      setOpen((o) => ({ ...o, ...Object.fromEntries([...groupsOf].map((g) => [g, true])) }));
    }
  }
  // A group the page asked to bring into view: opened, scrolled to, and marked.
  const listRef = useRef<HTMLDivElement | null>(null);
  const groupRefs = useRef(new Map<string, HTMLDivElement>());
  const [marked, setMarked] = useState<string | null>(null);
  useEffect(() => {
    if (!reveal) return;
    setOpen((o) => (o[reveal.group] ? o : { ...o, [reveal.group]: true }));
    setMarked(reveal.group);
    // Scroll once the opened rows have rendered: the panel's own list first,
    // then the page when the group is off screen (a phone's stacked layout).
    const frame = setTimeout(() => {
      const el = groupRefs.current.get(reveal.group);
      const list = listRef.current;
      if (!el) return;
      if (list && list.scrollHeight > list.clientHeight) {
        list.scrollBy({ top: el.getBoundingClientRect().top - list.getBoundingClientRect().top, behavior: "smooth" });
      }
      const top = el.getBoundingClientRect().top;
      if (typeof window !== "undefined" && (top < 0 || top > window.innerHeight - 96)) el.scrollIntoView({ block: "start", behavior: "smooth" });
    }, 30);
    const unmark = setTimeout(() => setMarked(null), 1800);
    return () => {
      clearTimeout(frame);
      clearTimeout(unmark);
    };
    // A new token is a new request; the group name rides with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal?.token]);
  // The result section likewise rests collapsed. Held here, not in the section,
  // so a user who opened it keeps it open across refinements and resets.
  const [resultOpen, setResultOpen] = useState(false);

  const freeCount = params.filter((p) => !p.fixed).length;
  // Current values of the tied rows (e.g. a moment amplitude "= hypot(…)" of
  // its reference): resolved from the other rows for display.
  const resolved = useMemo<Record<string, number> | null>(() => {
    if (!params.some((p) => p.expression)) return null;
    const values: Record<string, number> = {};
    for (const p of params) values[p.id] = p.value;
    try { return resolveTies(params, values); } catch { return null; }
  }, [params]);

  const setGroupFree = (rows: RefinementParameter[], free: boolean): void => {
    for (const p of rows) if (!isLocked(p)) onChange(p.id, { fixed: !free });
  };

  return (
    <div data-agent-card="parameters" style={{ ...card, display: "flex", flexDirection: "column", overflow: "hidden", height: "100%" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: `10px ${space.inset}` }}>
        <span style={uppercaseLabel}>{title ?? "Powder parameters"}</span>
        <span style={{ marginLeft: "auto", fontFamily: mono, fontSize: 11, color: color.faint }}>{freeCount} of {params.length} free</span>
        <button
          style={{ ...secondaryButton, padding: "3px 11px", fontSize: 11, ...(busy ? disabledStyle : {}) }}
          disabled={busy}
          // Called with nothing: the pages' reset takes the ids to reset, and the click event is not a list of them.
          onClick={() => onReset()}
          title="Reset all parameters to their initial values"
        >
          Reset
        </button>
      </div>
      <div style={actionBar}>
        {!phone && <PanelRunButtons {...run} />}
        {onMagnetic && (
          <button
            style={{ ...secondaryButton, flex: "0 0 auto", padding: "10px 13px", fontSize: 13, ...(busy ? disabledStyle : {}) }}
            disabled={busy}
            onClick={onMagnetic}
            title="Open the magnetic symmetry analysis with the current refined structure (lattice, positions, occupancies)"
          >
            Magnetic analysis →
          </button>
        )}
        {extraActions}
      </div>
      {frameworkControls && <div style={frameworkBar}>{frameworkControls}</div>}
      {notice}
      {highlight && (
        <div data-testid="parameters-highlight" role="status" style={highlightLine}>{highlight.note}</div>
      )}
      <div style={{ ...colHeader }}>
        <span>Parameter</span>
        <span>Value</span>
        <span>esd</span>
        <span>Refine</span>
      </div>
      <div ref={listRef} className="wb-param-list" style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        {groups.map((g) => {
          const togglable = g.rows.filter((p) => !isLocked(p));
          const groupFree = togglable.filter((p) => !p.fixed).length;
          const allFree = togglable.length > 0 && groupFree === togglable.length;
          return (
            <div
              key={g.name}
              data-group={g.name}
              ref={(el) => {
                if (el) groupRefs.current.set(g.name, el);
                else groupRefs.current.delete(g.name);
              }}
            >
              <div className="wb-param-group" style={{ ...groupHeader, ...(marked === g.name ? markedHeader : {}) }} onClick={() => setOpen((o) => ({ ...o, [g.name]: !o[g.name] }))}>
                <span style={{ color: color.primary, fontSize: 10 }}>{open[g.name] ? "▾" : "▸"}</span>
                <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase" }}>{g.name}</span>
                {groupInfo?.[g.name] && (
                  // Clicking the badge must not toggle the group open/closed.
                  <span onClick={(e) => e.stopPropagation()} style={{ display: "inline-flex" }}>
                    <InfoBadge text={groupInfo[g.name]} width={272} align="right" />
                  </span>
                )}
                <span style={{ fontFamily: mono, fontSize: 10.5, color: color.faint }}>{groupFree}/{togglable.length} free</span>
                <label style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4, fontSize: 10.5, color: color.faint }} onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={allFree} disabled={disabled || togglable.length === 0} onChange={(e) => setGroupFree(g.rows, e.target.checked)} style={{ accentColor: color.primary }} />
                  all
                </label>
              </div>
              {open[g.name] && groupControls?.[g.name] && (
                <div style={groupControlRow}>{groupControls[g.name]}</div>
              )}
              {open[g.name] &&
                g.rows.map((p) => (
                  <ParamRow key={p.id} param={p} esd={esd ? esd[p.id] : p.esd} onChange={onChange} disabled={disabled} resolvedValue={resolved?.[p.id]} highlighted={highlight?.rows.has(p.id) ?? false} />
                ))}
            </div>
          );
        })}
      </div>
      {warnings?.map((w) => (typeof w === "string" ? (
        <div key={w} role="alert" style={{ padding: "6px 10px", fontSize: 11.5, lineHeight: 1.4, color: color.warnInk, borderTop: `1px solid ${color.subtle}` }}>⚠ {w}</div>
      ) : (
        <div key={w.text} role="alert" style={{ padding: "6px 10px", fontSize: 11.5, lineHeight: 1.4, color: color.warnInk, borderTop: `1px solid ${color.subtle}` }}>
          ⚠ {w.text} <details style={{ display: "inline" }}><summary style={{ display: "inline", cursor: "pointer" }} aria-label="Why">?</summary> {w.details}</details>
        </div>
      )))}
      {result && <ResultSection result={result} open={resultOpen} onToggle={() => setResultOpen((o) => !o)} />}
      {phone && shown && <RunBar {...run} />}
    </div>
  );
}

function ParamRow({ param, esd, onChange, disabled, resolvedValue, highlighted = false }: { param: RefinementParameter; esd?: number | undefined; onChange: (id: string, patch: Partial<RefinementParameter>) => void; disabled?: boolean | undefined; resolvedValue?: number | undefined; highlighted?: boolean }): JSX.Element {
  const locked = isLocked(param);
  const [buf, setBuf] = useState<string | null>(null);
  // A tied row shows what its tie evaluates to right now — the stored value is
  // only a seed until the next refinement writes the resolved value back.
  const shown = buf ?? String(+(resolvedValue ?? param.value).toFixed(5));
  // Commit the edited value. `raw` (passed on Enter) is read straight from the
  // input, so a keypress applies even if React hasn't flushed the buffered state
  // yet — otherwise Enter could no-op and the profile would look unresponsive.
  const commit = (raw?: string): void => {
    const source = raw !== undefined ? raw : buf;
    if (source === null) return;
    const v = Number(source);
    if (Number.isFinite(v)) onChange(param.id, { value: v });
    setBuf(null);
  };
  const accent = !param.fixed && !locked ? color.primary : "transparent";
  return (
    <div
      {...(highlighted ? { "data-highlight": "true" } : {})}
      style={{ ...paramRow, borderLeft: `3px solid ${accent}`, cursor: locked || disabled ? "default" : "pointer", ...(highlighted ? { background: color.noteBg, boxShadow: `inset 0 0 0 1px ${color.noteBorder}` } : {}) }}
      onClick={() => !locked && !disabled && onChange(param.id, { fixed: !param.fixed })}
      title={param.label}
    >
      <span style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{param.label}</span>
      <input
        value={shown}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setBuf(e.target.value)}
        onBlur={() => commit()}
        onKeyDown={(e) => { if (e.key === "Enter") { commit((e.target as HTMLInputElement).value); (e.target as HTMLInputElement).blur(); } }}
        readOnly={!!param.expression}
        style={{ ...valueInput, ...(param.expression ? { opacity: 0.75 } : {}) }}
      />
      <span style={{ fontFamily: mono, fontSize: 11, color: color.faint }}>{esd !== undefined ? `±${+esd.toPrecision(2)}` : "—"}</span>
      <StatusPill param={param} locked={locked} />
    </div>
  );
}

function StatusPill({ param, locked }: { param: RefinementParameter; locked: boolean }): JSX.Element {
  if (param.expression) return <span style={{ ...pill, border: `1px solid ${color.subtle}`, background: color.pageBg, color: color.faint }} title={`Derived: ${param.expression}`}>= tied</span>;
  if (locked) return <span style={{ ...pill, border: `1px solid ${color.subtle}`, background: color.pageBg, color: color.faintest }}>calib</span>;
  if (!param.fixed) return <span style={{ ...pill, border: `1px solid ${color.primaryTintBorder}`, background: color.primaryTintBg, color: color.primary }}>● free</span>;
  return <span style={{ ...pill, border: `1px solid ${color.subtle2}`, background: "#f6f2ea", color: color.faint }}>○ fixed</span>;
}

/**
 * The run summary as ONE collapsible section pinned under the parameter list.
 * Collapsed it is a single line — status, cycle count, and a flag naming any
 * diagnostics — so a finished fit never squeezes the rows being worked on.
 * Expanded, the diagnostics and the cycle history share a height-capped body
 * that scrolls on its own instead of pushing the parameter list up.
 */
function ResultSection({ result, open, onToggle }: { result: RefinementResult; open: boolean; onToggle: () => void }): JSX.Element {
  const d = result.diagnostics;
  const flags = d
    ? [d.svdZeroCount > 0 && "SVD null direction", d.highCorrelations.length > 0 && "high correlation", d.atBounds.length > 0 && "at bound"].filter((f): f is string => !!f)
    : [];
  const converged = result.status === "converged";
  const cycles = result.history.length;
  const atomMove = atomMoveReading(result);
  return (
    <div data-agent-card="result" style={footer}>
      <div style={resultHeader} onClick={onToggle} role="button" aria-expanded={open}>
        <span style={{ color: color.primary, fontSize: 10 }}>{open ? "▾" : "▸"}</span>
        <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase" }}>Result</span>
        {/* wR lives on the pattern plot (one readout per page); GoF in the quality rail. */}
        <span style={{ ...statusPill, ...(converged ? okTone : noteTone) }}>{result.status} · {cycles} cycle{cycles === 1 ? "" : "s"}</span>
        {flags.length > 0 && (
          <span style={{ ...flagText, color: color.noteInk }} title={flags.join(", ")}>⚠ {flags.join(" · ")}</span>
        )}
      </div>
      {/* A cycle that moved an atom far (THY-128): one plain line, shown whether or not the section is open; the account behind the "?". */}
      {atomMove && (
        <div data-result-warning="atom-move" style={{ ...banner, ...noteTone, display: "flex", alignItems: "center", gap: 6 }}>
          <span>⚠ {atomMove.summary}</span>
          <InfoBadge text={atomMove.detail} width={300} />
        </div>
      )}
      {open && (
        <div className="wb-grow-box" style={resultBody}>
          {flags.length > 0 && d && (
            <div style={{ ...banner, ...noteTone }}>
              {d.svdZeroCount > 0 && <div>SVD dropped {d.svdZeroCount} near-null direction{d.svdZeroCount === 1 ? "" : "s"}.</div>}
              {d.highCorrelations.length > 0 && (
                <div>
                  High correlation:{" "}
                  {d.highCorrelations.slice(0, 3).map((c, i) => (
                    // Each pair stays on one line — the narrow rail must never split a name from its coefficient.
                    <span key={`${c.parameterIdA}/${c.parameterIdB}`} style={{ whiteSpace: "nowrap" }}>{i > 0 && "; "}{c.parameterIdA}/{c.parameterIdB} {c.coefficient.toFixed(2)}</span>
                  ))}
                </div>
              )}
              {d.atBounds.length > 0 && <div>At bound: {d.atBounds.map((b) => b.parameterId).join(", ")}.</div>}
            </div>
          )}
          <table style={{ fontSize: 11, fontFamily: mono, borderCollapse: "collapse" }}>
            <thead><tr><th style={hcell}>cycle</th><th style={hcell}>χ²</th><th style={hcell}>wR %</th></tr></thead>
            <tbody>
              {result.history.map((h) => (
                <tr key={h.iteration}>
                  <td style={hcell}>{h.iteration}</td>
                  <td style={hcell}>{h.chiSquared.toPrecision(4)}</td>
                  <td style={hcell}>{(100 * (h.agreement.rWeighted ?? 0)).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * The row's columns: label, value, esd, status. The label takes what is left
 * and ends in an ellipsis; the gap keeps it off the value field and the esd
 * off the status pill in a narrow panel (a phone, or beside the open Copilot
 * drawer), where a nine-character esd fills its column.
 */
const PARAM_COLUMNS = "minmax(0, 1fr) 88px 62px 56px";
const PARAM_COLUMN_GAP = 6;
const colHeader: CSSProperties = { display: "grid", gridTemplateColumns: PARAM_COLUMNS, columnGap: PARAM_COLUMN_GAP, padding: `6px ${space.inset}`, borderBottom: `1px solid ${color.border}`, ...uppercaseLabel };
const groupHeader: CSSProperties = { display: "flex", alignItems: "center", gap: 8, background: color.groupBg, borderTop: `1px solid ${color.subtle}`, padding: `8px ${space.inset}`, cursor: "pointer", transition: "background 400ms, box-shadow 400ms" };
/** A group the page just brought into view (the Validation view's "Open …"). */
const markedHeader: CSSProperties = { background: color.primaryTintBg, boxShadow: `inset 3px 0 0 ${color.primary}` };
const paramRow: CSSProperties = { display: "grid", gridTemplateColumns: PARAM_COLUMNS, columnGap: PARAM_COLUMN_GAP, alignItems: "center", padding: `4px ${space.inset} 4px calc(${space.inset} + 12px)`, borderTop: `1px solid ${color.subtle2}` };
const groupControlRow: CSSProperties = { display: "flex", alignItems: "center", gap: 8, rowGap: 5, flexWrap: "wrap", padding: `7px ${space.inset} 7px calc(${space.inset} + 12px)`, borderTop: `1px solid ${color.subtle2}`, fontSize: 12, color: color.secondary };
const valueInput: CSSProperties = { width: 88, border: `1px solid ${color.input}`, borderRadius: 7, fontSize: 12, fontFamily: mono, padding: "2px 6px", background: "#fff" };
const pill: CSSProperties = { fontSize: 11, padding: "1px 8px", borderRadius: 999, textAlign: "center", justifySelf: "start" };
const actionBar: CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: `10px ${space.inset}`, borderBottom: `1px solid ${color.border}`, background: color.muted2 };
const frameworkBar: CSSProperties = { display: "flex", alignItems: "center", gap: 10, rowGap: 6, flexWrap: "wrap", padding: `8px ${space.inset}`, borderBottom: `1px solid ${color.border}`, fontSize: 12, color: color.secondary };
const footer: CSSProperties = { flexShrink: 0, borderTop: `1px solid ${color.border}`, background: color.muted2 };
const resultHeader: CSSProperties = { display: "flex", alignItems: "center", gap: 8, minWidth: 0, padding: `8px ${space.inset}`, cursor: "pointer" };
const resultBody: CSSProperties = { maxHeight: "30vh", overflowY: "auto", padding: `0 ${space.inset} 10px calc(${space.inset} + 18px)`, display: "flex", flexDirection: "column", gap: 8 };
const statusPill: CSSProperties = { ...pill, flexShrink: 0, whiteSpace: "nowrap" };
const flagText: CSSProperties = { marginLeft: "auto", minWidth: 0, fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const okTone: CSSProperties = { background: color.okBg, border: `1px solid ${color.okBorder}`, color: color.okInk };
const noteTone: CSSProperties = { background: color.noteBg, border: `1px solid ${color.noteBorder}`, color: color.noteInk };
const banner: CSSProperties = { borderRadius: 8, padding: "6px 10px", fontSize: 12 };
const hcell: CSSProperties = { padding: "1px 10px 1px 0", textAlign: "left", color: color.faint };
const highlightLine: CSSProperties = { padding: `6px ${space.inset}`, fontSize: 12, lineHeight: 1.4, color: color.noteInk, background: color.noteBg, borderBottom: `1px solid ${color.noteBorder}` };
const disabledStyle: CSSProperties = { opacity: 0.55, cursor: "not-allowed" };
