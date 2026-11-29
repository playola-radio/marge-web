import { useEffect, useMemo, useRef, useState } from "react";
import type { DiffHunk, Step, Thread } from "../../Services/PrReviewerService";
import {
  isMarkdownBlock,
  runStats,
  stepBlocks,
  type DocIndex,
  type RoleOf,
  type StepBlock,
} from "./diffModel";
import { markdownView, type MdItem } from "./markdownBlocks";
import { useMarkdownFile } from "./markdownFiles";
import SplitDiff, {
  type LineSelection,
  type OpenLine,
  type RenderAfterRow,
  type Side,
} from "./SplitDiff";
import { useAsk } from "./askContext";
import { InlineThread, LineComposer } from "./AskPieces";

/** What one diff block's hunks get for asking about lines. */
type BlockAsk = {
  selection: LineSelection;
  renderAfterRow: RenderAfterRow;
  openLineFor: (hunk: DiffHunk) => OpenLine | undefined;
  /** Set while a rail jump targets a thread in this block. */
  jumpNonce?: number;
  /** Closes the line composer if it's open in this block. */
  closeComposer: () => void;
};

const rowIn = (hunk: DiffHunk, side: Side, lineNo: number) =>
  hunk.lines.some((l) => (side === "old" ? l.oldNo : l.newNo) === lineNo);

const byOldest = (a: Thread, b: Thread) =>
  Date.parse(a.createdAt) - Date.parse(b.createdAt);

/** One step: its explanation, then one diff block per file it touches. */
export default function StepView({
  step,
  index,
  roleOf,
  runId,
  chapterKey,
  stepIdx,
  chapterNumber,
}: {
  step: Step;
  index: DocIndex;
  roleOf: RoleOf;
  runId: string;
  chapterKey: string;
  stepIdx: number;
  chapterNumber: number;
}) {
  const blocks = useMemo(() => stepBlocks(index, step), [index, step]);
  const ask = useAsk()!;
  const askFor = (blockIdx: number): BlockAsk => {
    const { api, composer, expanded, jump } = ask;
    // Each line thread renders once: under its row in the first block of
    // this step that shows that file and row.
    const owned = api.current
      .filter((t) => {
        const a = t.anchor;
        if (a.kind !== "lines" || a.chapterKey !== chapterKey) return false;
        if (a.step !== stepIdx) return false;
        const owner = blocks.findIndex(
          (b) =>
            b.path === a.path && b.hunks.some((h) => rowIn(h, a.side, a.end)),
        );
        return owner === blockIdx;
      })
      .sort(byOldest);
    const block = blocks[blockIdx];
    const open =
      composer?.kind === "lines" &&
      composer.chapterKey === chapterKey &&
      composer.step === stepIdx &&
      composer.blockIndex === blockIdx
        ? composer
        : null;
    const jumped = jump ? owned.find((t) => t.id === jump.threadId) : undefined;
    return {
      selection: {
        disabled: api.load !== "ready",
        isMarked: (side, lineNo) => {
          if (open && open.side === side) {
            if (lineNo >= open.start && lineNo <= open.end) return true;
          }
          return owned.some((t) => {
            const a = t.anchor;
            return (
              a.kind === "lines" &&
              expanded.has(t.id) &&
              a.side === side &&
              lineNo >= a.start &&
              lineNo <= a.end
            );
          });
        },
        onLineClick: (side, lineNo, extend) => {
          if (extend && open && open.side === side) {
            ask.setComposer({
              ...open,
              start: Math.min(open.from, lineNo),
              end: Math.max(open.from, lineNo),
            });
            return;
          }
          ask.setComposer({
            kind: "lines",
            chapterKey,
            step: stepIdx,
            blockIndex: blockIdx,
            path: block.path,
            side,
            start: lineNo,
            end: lineNo,
            from: lineNo,
          });
        },
      },
      renderAfterRow: (side, lineNo) => {
        const here = owned.filter(
          (t) =>
            t.anchor.kind === "lines" &&
            t.anchor.side === side &&
            t.anchor.end === lineNo,
        );
        const composerHere =
          open && open.side === side && open.end === lineNo ? open : null;
        if (here.length === 0 && !composerHere) return null;
        return (
          <div className="inline-threads">
            {here.map((t) => (
              <InlineThread key={t.id} thread={t} />
            ))}
            {composerHere ? (
              <LineComposer
                composer={composerHere}
                chapterNumber={chapterNumber}
              />
            ) : null}
          </div>
        );
      },
      openLineFor: (hunk) => {
        if (!jump || !jumped || jumped.anchor.kind !== "lines") return;
        const { side, end } = jumped.anchor;
        return rowIn(hunk, side, end)
          ? { side, lineNo: end, nonce: jump.nonce }
          : undefined;
      },
      jumpNonce: jumped ? jump!.nonce : undefined,
      closeComposer: () => {
        if (open) ask.setComposer(null);
      },
    };
  };
  return (
    <li className="step">
      {step.explanation ? (
        <p className="step__explanation">{step.explanation}</p>
      ) : null}
      {blocks.map((block, i) =>
        isMarkdownBlock(block) ? (
          <MarkdownBlockView
            key={`${block.path}-${i}`}
            block={block}
            index={index}
            roleOf={roleOf}
            runId={runId}
            ask={askFor(i)}
          />
        ) : (
          <CodeBlock
            key={`${block.path}-${i}`}
            block={block}
            index={index}
            roleOf={roleOf}
            ask={askFor(i)}
          />
        ),
      )}
    </li>
  );
}

function BlockHead({
  block,
  index,
  children,
}: {
  block: StepBlock;
  index: DocIndex;
  children?: React.ReactNode;
}) {
  const stats = runStats(index, block.runIds);
  return (
    <div className="block-head">
      <span className="block-head__path">{block.path}</span>
      <span className="block-head__counts">
        <span className="count-add">+{stats.added}</span>{" "}
        <span className="count-del">−{stats.removed}</span>
      </span>
      {children}
    </div>
  );
}

function CodeBlock({
  block,
  index,
  roleOf,
  ask,
}: {
  block: StepBlock;
  index: DocIndex;
  roleOf: RoleOf;
  ask: BlockAsk;
}) {
  return (
    <div className="block">
      <BlockHead block={block} index={index} />
      <CodeDiff block={block} roleOf={roleOf} ask={ask} />
    </div>
  );
}

function CodeDiff({
  block,
  roleOf,
  ask,
}: {
  block: StepBlock;
  roleOf: RoleOf;
  ask: BlockAsk;
}) {
  const focus = useMemo(() => new Set(block.runIds), [block.runIds]);
  if (block.hunks.length === 0) {
    return (
      <p className="block__empty">
        {block.file?.binary
          ? "Binary file — no line changes to show."
          : "No line changes to show (a rename or mode change)."}
      </p>
    );
  }
  return (
    <>
      {block.hunks.map((hunk, i) => (
        <SplitDiff
          key={i}
          hunk={hunk}
          roleOf={roleOf}
          focus={focus}
          selection={ask.selection}
          renderAfterRow={ask.renderAfterRow}
          openLine={ask.openLineFor(hunk)}
        />
      ))}
    </>
  );
}

/** A markdown file block: Rendered (default) or Code, per block. */
function MarkdownBlockView({
  block,
  index,
  roleOf,
  runId,
  ask,
}: {
  block: StepBlock;
  index: DocIndex;
  roleOf: RoleOf;
  runId: string;
  ask: BlockAsk;
}) {
  const [mode, setMode] = useState<"rendered" | "code">("rendered");
  const [renderAttempt, setRenderAttempt] = useState(0);
  const jumpNonce = ask.jumpNonce;
  useEffect(() => {
    // A rail jump to a line thread here shows the block as code.
    if (jumpNonce !== undefined) setMode("code");
  }, [jumpNonce]);
  return (
    <div className="block">
      <BlockHead block={block} index={index}>
        <span className="view-toggle" role="group" aria-label="View">
          <button
            type="button"
            aria-pressed={mode === "rendered"}
            onClick={() => {
              setMode("rendered");
              setRenderAttempt((n) => n + 1);
              ask.closeComposer();
            }}
          >
            Rendered
          </button>
          <button
            type="button"
            aria-pressed={mode === "code"}
            onClick={() => setMode("code")}
          >
            Code
          </button>
        </span>
      </BlockHead>
      {mode === "rendered" ? (
        <RenderedMarkdown
          block={block}
          roleOf={roleOf}
          runId={runId}
          attempt={renderAttempt}
          ask={ask}
        />
      ) : (
        <CodeDiff block={block} roleOf={roleOf} ask={ask} />
      )}
    </div>
  );
}

function RenderedMarkdown({
  block,
  roleOf,
  runId,
  attempt,
  ask,
}: {
  block: StepBlock;
  roleOf: RoleOf;
  runId: string;
  attempt: number;
  ask: BlockAsk;
}) {
  const { file, reload } = useMarkdownFile(runId, block.path);
  const seen = useRef(attempt);
  useEffect(() => {
    // Pressing Rendered again after a failure retries the fetch.
    if (attempt !== seen.current) {
      seen.current = attempt;
      if (file.kind === "failed") reload();
    }
  }, [attempt, file.kind, reload]);
  const view = useMemo(
    () =>
      file.kind === "loaded" ? markdownView(file.text, block, roleOf) : null,
    [file, block, roleOf],
  );
  if (file.kind === "loading") {
    return (
      <p role="status" className="md-status">
        Loading rendered view…
      </p>
    );
  }
  if (file.kind === "failed" || !view) {
    return (
      <>
        <p className="md-fallback">
          Couldn't render this file:{" "}
          {file.kind === "failed" ? file.reason : "unknown error"}.
        </p>
        <CodeDiff block={block} roleOf={roleOf} ask={ask} />
      </>
    );
  }
  return (
    <div className={`md-view${view.wholeFileAdded ? " md-view--added" : ""}`}>
      {view.entries.map((entry) =>
        entry.kind === "bar" ? (
          <MdBar key={entry.key} items={entry.items} blocks={entry.blocks} />
        ) : (
          <MdItemView key={entry.key} item={entry} />
        ),
      )}
    </div>
  );
}

function MdBar({ items, blocks }: { items: MdItem[]; blocks: number }) {
  const [open, setOpen] = useState(false);
  const first = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) first.current?.focus();
  }, [open]);
  if (open) {
    return (
      <div ref={first} tabIndex={-1} className="md-revealed">
        {items.map((item) => (
          <MdItemView key={item.key} item={item} />
        ))}
      </div>
    );
  }
  const removals = items.filter((i) => i.kind === "marker").length;
  const label =
    blocks > 0
      ? `${blocks} ${blocks === 1 ? "block" : "blocks"}`
      : `${removals} ${removals === 1 ? "removal" : "removals"}`;
  return (
    <button
      type="button"
      className="diff__bar md-bar"
      aria-expanded="false"
      onClick={() => setOpen(true)}
    >
      ▸ {label}
    </button>
  );
}

function MdItemView({ item }: { item: MdItem }) {
  if (item.kind === "marker") {
    return (
      <div
        className={`md-marker${item.role ? ` md-marker--${item.role}` : ""}`}
      >
        − {item.count} {item.count === 1 ? "line" : "lines"} removed
        {item.role === "later" && item.laterChapter !== undefined ? (
          <span className="diff__tag">ch {item.laterChapter}</span>
        ) : item.role === "excluded" ? (
          <span className="diff__tag">not in a chapter</span>
        ) : null}
      </div>
    );
  }
  return (
    <div className="md-block">
      {item.laterChapters.length || item.excluded ? (
        <div className="md-block__tags">
          {item.laterChapters.map((n) => (
            <span key={n} className="diff__tag">
              ch {n}
            </span>
          ))}
          {item.excluded ? (
            <span className="diff__tag">not in a chapter</span>
          ) : null}
        </div>
      ) : null}
      {item.changedHere ? (
        <span className="visually-hidden">changed in this step</span>
      ) : null}
      <div dangerouslySetInnerHTML={{ __html: item.html }} />
    </div>
  );
}
