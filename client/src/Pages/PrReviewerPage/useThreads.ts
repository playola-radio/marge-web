import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import {
  askThread,
  listThreads,
  sendMessage as postMessage,
  setResolved as saveResolved,
  type Thread,
  type ThreadAnchor,
} from "../../Services/PrReviewerService";
import { readSession } from "../../utils/session";
import { useSignedOut } from "./usePrReviewer";
import {
  isUnread as unreadIn,
  latestAnswerId,
  readSeen,
  writeSeen,
  type Seen,
} from "./unread";

export const THREADS_POLL_MS = 1_500;

export type ThreadsLoad = "loading" | "error" | "ready";

export type AskResult =
  | { kind: "ok"; thread: Thread }
  | { kind: "too_many" }
  | { kind: "failed" };

export const isWaiting = (t: Thread) =>
  t.status === "queued" || t.status === "asking";

function statusOf(error: unknown): number | undefined {
  return axios.isAxiosError(error) ? error.response?.status : undefined;
}

/**
 * The reader's question threads on this PR (design 004): the first load,
 * polling while any thread is waiting, asking, following up and the
 * optimistic Resolved mark, and which answers the reader has seen.
 */
export function useThreads(
  org: string,
  repo: string,
  prNumber: string,
  runId: string,
  showNote: (message: string) => void,
) {
  const [load, setLoad] = useState<ThreadsLoad>("loading");
  const [stored, setStored] = useState<Thread[]>([]);
  /** Resolved marks still being saved, shown over the server's list. */
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const email = readSession()?.email ?? "";
  const [seen, setSeen] = useState<Seen>(() => readSeen(email));

  const signedOut = useSignedOut();
  const mounted = useRef(true);
  /** Bumped when a list request starts and when a mutation settles. */
  const counter = useRef(0);
  const mutations = useRef(0);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const polling = useRef(false);
  const storedRef = useRef(stored);
  storedRef.current = stored;
  const saves = useRef(new Map<string, Promise<void>>());

  /** One list request; its response is dropped if a mutation raced it. */
  const fetchList = useCallback(async (): Promise<
    "ok" | "dropped" | "failed"
  > => {
    counter.current += 1;
    const mine = counter.current;
    const startedDuringMutation = mutations.current > 0;
    try {
      const threads = await listThreads(org, repo, prNumber);
      if (!mounted.current) return "dropped";
      if (startedDuringMutation || counter.current !== mine) return "dropped";
      storedRef.current = threads;
      setStored(threads);
      return "ok";
    } catch (error) {
      if (!mounted.current) return "dropped";
      if (signedOut(error)) return "dropped";
      return "failed";
    }
  }, [org, prNumber, repo, signedOut]);

  const schedulePoll = useCallback(() => {
    if (polling.current || !mounted.current) return;
    if (!storedRef.current.some(isWaiting)) return;
    polling.current = true;
    pollTimer.current = setTimeout(async () => {
      await fetchList();
      polling.current = false;
      pollTimer.current = undefined;
      if (mounted.current) schedulePoll();
    }, THREADS_POLL_MS);
  }, [fetchList]);

  const firstLoad = useCallback(async () => {
    setLoad("loading");
    let result = await fetchList();
    // A list dropped for a racing request is simply read again.
    for (let i = 0; i < 3 && result === "dropped" && mounted.current; i += 1)
      result = await fetchList();
    if (!mounted.current) return;
    if (result === "failed") setLoad("error");
    else if (result === "ok") setLoad("ready");
  }, [fetchList]);

  useEffect(() => {
    mounted.current = true;
    void firstLoad();
    return () => {
      mounted.current = false;
      clearTimeout(pollTimer.current);
      pollTimer.current = undefined;
      polling.current = false;
    };
    // The PR and run are fixed for this hook's life (the view is keyed by run).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Poll while any thread is waiting; stop once none is.
  useEffect(() => {
    if (load === "ready") schedulePoll();
  }, [load, stored, schedulePoll]);

  const mutate = useCallback(async <T>(work: () => Promise<T>): Promise<T> => {
    mutations.current += 1;
    try {
      return await work();
    } finally {
      mutations.current -= 1;
      counter.current += 1;
    }
  }, []);

  const merge = useCallback((thread: Thread, first: boolean) => {
    setStored((prev) => {
      const at = prev.findIndex((t) => t.id === thread.id);
      let next: Thread[];
      if (at >= 0) {
        next = [...prev];
        next[at] = thread;
      } else if (first) next = [thread, ...prev];
      else next = [...prev, thread];
      storedRef.current = next;
      return next;
    });
  }, []);

  const resultOf = useCallback(
    (error: unknown): AskResult => {
      if (signedOut(error)) return { kind: "failed" };
      return statusOf(error) === 429
        ? { kind: "too_many" }
        : { kind: "failed" };
    },
    [signedOut],
  );

  const ask = useCallback(
    async (anchor: ThreadAnchor, question: string): Promise<AskResult> => {
      try {
        const thread = await mutate(() => askThread(runId, anchor, question));
        if (mounted.current) merge(thread, true);
        return { kind: "ok", thread };
      } catch (error) {
        return resultOf(error);
      }
    },
    [merge, mutate, resultOf, runId],
  );

  const sendMessage = useCallback(
    async (threadId: string, question: string): Promise<AskResult> => {
      try {
        const thread = await mutate(() =>
          postMessage(runId, threadId, question),
        );
        if (mounted.current) merge(thread, false);
        return { kind: "ok", thread };
      } catch (error) {
        return resultOf(error);
      }
    },
    [merge, mutate, resultOf, runId],
  );

  const setResolved = useCallback(
    async (threadId: string, resolved: boolean) => {
      setOverrides((o) => ({ ...o, [threadId]: resolved }));
      // One thread's saves go out in click order.
      const save = (saves.current.get(threadId) ?? Promise.resolve())
        .catch(() => {})
        .then(() => mutate(() => saveResolved(runId, threadId, resolved)));
      saves.current.set(threadId, save);
      const latest = () => saves.current.get(threadId) === save;
      const dropOverride = () =>
        setOverrides((o) => {
          const next = { ...o };
          delete next[threadId];
          return next;
        });
      try {
        await save;
        if (!mounted.current) return;
        setStored((prev) => {
          const next = prev.map((t) =>
            t.id === threadId ? { ...t, resolved } : t,
          );
          storedRef.current = next;
          return next;
        });
        if (latest()) dropOverride();
      } catch (error) {
        if (!mounted.current || signedOut(error)) return;
        if (!latest()) return;
        dropOverride();
        showNote("Couldn't save your Resolved mark. Please try again.");
      }
    },
    [mutate, runId, showNote, signedOut],
  );

  const threads = useMemo(
    () =>
      stored.map((t) =>
        t.id in overrides ? { ...t, resolved: overrides[t.id] } : t,
      ),
    [overrides, stored],
  );
  const current = useMemo(
    () => threads.filter((t) => t.runId === runId),
    [runId, threads],
  );
  const earlier = useMemo(
    () => threads.filter((t) => t.runId !== runId),
    [runId, threads],
  );

  const isUnread = useCallback(
    (thread: Thread) =>
      thread.runId === runId && !thread.resolved && unreadIn(thread, seen),
    [runId, seen],
  );

  const markSeen = useCallback(
    (thread: Thread) => {
      const latest = latestAnswerId(thread);
      if (!latest) return;
      setSeen((prev) =>
        prev[thread.id] === latest ? prev : { ...prev, [thread.id]: latest },
      );
      // Merge into what's stored now, so another open tab's marks survive.
      if (email) writeSeen(email, { ...readSeen(email), [thread.id]: latest });
    },
    [email],
  );

  return {
    load,
    retry: () => void firstLoad(),
    threads,
    current,
    earlier,
    ask,
    sendMessage,
    setResolved,
    isUnread,
    markSeen,
    /** The signed-in reader's initial, for "You". */
    initial: (email[0] ?? "?").toUpperCase(),
  };
}

export type ThreadsApi = ReturnType<typeof useThreads>;
