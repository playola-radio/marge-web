import { Fragment, useEffect, useRef, useState } from "react";
import type { DiffHunk, DiffLine } from "../../Services/PrReviewerService";
import {
  barLabel,
  segmentHunk,
  splitRows,
  type RoleOf,
  type Segment,
} from "./diffModel";

export type Side = "old" | "new";

/** Line-number buttons for asking about lines (chapter order only). */
export type LineSelection = {
  disabled: boolean;
  /** Tinted: the selection, and the lines of an expanded line thread. */
  isMarked: (side: Side, lineNo: number) => boolean;
  onLineClick: (side: Side, lineNo: number, extend: boolean) => void;
};

/** Open the folded region holding this line; the nonce re-runs it. */
export type OpenLine = { side: Side; lineNo: number; nonce: number };

export type RenderAfterRow = (side: Side, lineNo: number) => React.ReactNode;

type Extras = {
  selection?: LineSelection;
  renderAfterRow?: RenderAfterRow;
};

/**
 * One hunk as a side-by-side diff: base on the left, head on the right.
 * With `focus`, only the focus runs' ±3-line windows show; the rest sits
 * behind expandable bars. With `badgeOf` (file order view), every changed
 * line carries its chapter-number badge.
 */
export default function SplitDiff({
  hunk,
  roleOf,
  focus,
  badgeOf,
  selection,
  renderAfterRow,
  openLine,
}: {
  hunk: DiffHunk;
  roleOf: RoleOf;
  focus?: Set<string>;
  badgeOf?: (runId: string | undefined) => string;
  selection?: LineSelection;
  renderAfterRow?: RenderAfterRow;
  openLine?: OpenLine;
}) {
  const segments: Segment[] = focus
    ? segmentHunk(hunk, focus)
    : [{ kind: "lines", start: 0, end: hunk.lines.length }];
  return (
    <div className="diff" role="group" aria-label={`Changes ${hunk.header}`}>
      <div className="diff__hunk-header">
        <span>{hunk.header}</span>
      </div>
      {segments.map((seg) =>
        seg.kind === "lines" ? (
          <Rows
            key={seg.start}
            lines={hunk.lines.slice(seg.start, seg.end)}
            roleOf={roleOf}
            badgeOf={badgeOf}
            selection={selection}
            renderAfterRow={renderAfterRow}
          />
        ) : (
          <Bar
            key={seg.start}
            lines={hunk.lines.slice(seg.start, seg.end)}
            roleOf={roleOf}
            selection={selection}
            renderAfterRow={renderAfterRow}
            openLine={openLine}
          />
        ),
      )}
    </div>
  );
}

function Bar({
  lines,
  roleOf,
  selection,
  renderAfterRow,
  openLine,
}: {
  lines: DiffLine[];
  roleOf: RoleOf;
  openLine?: OpenLine;
} & Extras) {
  const [open, setOpen] = useState(false);
  const firstRow = useRef<HTMLDivElement>(null);
  /** Opened by a jump, not a click: leave focus where it is. */
  const quiet = useRef(false);
  useEffect(() => {
    if (open && !quiet.current) firstRow.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!openLine) return;
    const holds = lines.some(
      (l) => (openLine.side === "old" ? l.oldNo : l.newNo) === openLine.lineNo,
    );
    if (holds) {
      quiet.current = true;
      setOpen(true);
    }
    // Runs for each new jump (its nonce), even when already mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openLine]);
  if (open) {
    return (
      <Rows
        lines={lines}
        roleOf={roleOf}
        firstRef={firstRow}
        selection={selection}
        renderAfterRow={renderAfterRow}
      />
    );
  }
  return (
    <div className="diff__bar-row">
      <button
        type="button"
        className="diff__bar"
        aria-expanded="false"
        onClick={() => setOpen(true)}
      >
        ▸ {barLabel(lines, roleOf)}
      </button>
    </div>
  );
}

function Rows({
  lines,
  roleOf,
  badgeOf,
  firstRef,
  selection,
  renderAfterRow,
}: {
  lines: DiffLine[];
  roleOf: RoleOf;
  badgeOf?: (runId: string | undefined) => string;
  firstRef?: React.Ref<HTMLDivElement>;
} & Extras) {
  return (
    <>
      {splitRows(lines).map((row, i) => {
        const oldNo = row.left?.oldNo;
        const newNo = row.right?.newNo;
        // Keyed by side, so one side's slot opening doesn't remount the other.
        const after = renderAfterRow
          ? (
              [
                ["old", oldNo],
                ["new", newNo],
              ] as const
            )
              .map(([side, no]) => ({
                side,
                node: no !== undefined ? renderAfterRow(side, no) : null,
              }))
              .filter(
                ({ node }) =>
                  node !== null && node !== undefined && node !== false,
              )
          : [];
        return (
          <Fragment key={i}>
            <div
              className="diff__row"
              ref={i === 0 ? firstRef : undefined}
              tabIndex={i === 0 && firstRef ? -1 : undefined}
            >
              <Cell
                line={row.left}
                side="old"
                roleOf={roleOf}
                badgeOf={badgeOf}
                selection={selection}
              />
              <Cell
                line={row.right}
                side="new"
                roleOf={roleOf}
                badgeOf={badgeOf}
                selection={selection}
              />
            </div>
            {after.map(({ side, node }) => (
              <div key={side} className="diff__slot">
                {node}
              </div>
            ))}
          </Fragment>
        );
      })}
    </>
  );
}

function Cell({
  line,
  side,
  roleOf,
  badgeOf,
  selection,
}: {
  line: DiffLine | null;
  side: Side;
  roleOf: RoleOf;
  badgeOf?: (runId: string | undefined) => string;
  selection?: LineSelection;
}) {
  if (!line) {
    return <div className="diff__cell diff__cell--empty" />;
  }
  const changed = line.kind !== " ";
  const r = changed ? roleOf(line.runId) : null;
  const role = changed ? (r?.role ?? "earlier") : null;
  const kind = line.kind === "+" ? "add" : line.kind === "-" ? "del" : "ctx";
  const no = side === "old" ? line.oldNo : line.newNo;
  const marked =
    !!selection && no !== undefined && selection.isMarked(side, no);
  return (
    <div
      className={`diff__cell diff__cell--${kind}${role ? ` diff__cell--${role}` : ""}${marked ? " diff__cell--marked" : ""}`}
      data-role={role ?? undefined}
    >
      {selection && no !== undefined ? (
        <button
          type="button"
          className="diff__no diff__no--button"
          aria-label={`${side === "old" ? "Old" : "New"} line ${no}`}
          aria-pressed={marked}
          disabled={selection.disabled}
          onMouseDown={(e) => {
            // Keep shift-click from selecting the page's text.
            if (e.shiftKey) e.preventDefault();
          }}
          onClick={(e) => selection.onLineClick(side, no, e.shiftKey)}
        >
          {no}
        </button>
      ) : (
        <span className="diff__no">{no}</span>
      )}
      <span className="diff__marker" aria-hidden={!changed}>
        {line.kind === "+" ? "+" : line.kind === "-" ? "−" : " "}
      </span>
      <span className="diff__text">{line.text}</span>
      {changed && badgeOf ? (
        <span className="diff__badge">{badgeOf(line.runId)}</span>
      ) : role === "later" && r?.chapter !== undefined ? (
        <span className="diff__tag">ch {r.chapter}</span>
      ) : role === "excluded" ? (
        <span className="diff__tag">not in a chapter</span>
      ) : null}
    </div>
  );
}
