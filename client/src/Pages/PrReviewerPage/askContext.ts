import { createContext, useContext } from "react";
import type { ThreadAnchor } from "../../Services/PrReviewerService";
import type { ThreadsApi } from "./useThreads";
import type { Side } from "./SplitDiff";

/** The one open new-question composer on the page. */
export type OpenComposer =
  | null
  | {
      kind: "lines";
      chapterKey: string;
      step: number;
      blockIndex: number;
      path: string;
      side: Side;
      start: number;
      end: number;
      /** The first-clicked line, which a shift-click extends from. */
      from: number;
    }
  | { kind: "chapter"; chapterKey: string };

export type JumpTarget = { threadId: string; nonce: number } | null;

/** What the chapter cards and diffs need for asking (ChaptersView owns it). */
export type AskContextValue = {
  api: ThreadsApi;
  composer: OpenComposer;
  setComposer: (c: OpenComposer) => void;
  expanded: Set<string>;
  setThreadOpen: (threadId: string, open: boolean) => void;
  jump: JumpTarget;
  jumpDone: (nonce: number) => void;
  /** Asks a new question; on success closes the composer and opens the thread. */
  askNew: (anchor: ThreadAnchor, text: string) => ReturnType<ThreadsApi["ask"]>;
};

export const AskContext = createContext<AskContextValue | null>(null);

export const useAsk = () => useContext(AskContext);

export const askHint = (chapterNumber: number) =>
  `The model sees chapter ${chapterNumber}, its diff and the whole PR, and can open files at either revision.`;
