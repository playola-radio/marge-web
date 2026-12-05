import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { clearSession } from "../utils/session";

export type LoadOnceState<T> =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "notFound" }
  | { kind: "loaded"; data: T };

/**
 * Loads once on mount, and again whenever `load` changes; never polls.
 * Each request takes a number from one increasing counter and only the newest
 * may set state, so a late answer from an earlier `load`, an unmounted page or
 * React's StrictMode double mount can never overwrite the current one.
 */
export function useLoadOnce<T>(load: () => Promise<T>): {
  state: LoadOnceState<T>;
  retry: () => void;
} {
  const [state, setState] = useState<LoadOnceState<T>>({ kind: "loading" });
  const navigate = useNavigate();
  const latest = useRef(0);
  const retrying = useRef<number | null>(null);

  const run = useCallback(
    async (request: number) => {
      try {
        const data = await load();
        if (latest.current === request) setState({ kind: "loaded", data });
      } catch (error) {
        if (latest.current !== request) return;
        const status = axios.isAxiosError(error)
          ? error.response?.status
          : undefined;
        if (status === 401) {
          clearSession();
          const page = encodeURIComponent(window.location.pathname);
          navigate(`/?redirectTo=${page}`, { replace: true });
          return;
        }
        setState(
          status === 400 || status === 404
            ? { kind: "notFound" }
            : { kind: "error" },
        );
      }
    },
    [load, navigate],
  );

  useEffect(() => {
    latest.current += 1;
    const request = latest.current;
    setState({ kind: "loading" });
    void run(request);
    return () => {
      // Whatever is still running for this `load` is now stale.
      latest.current += 1;
    };
  }, [run]);

  const retry = useCallback(() => {
    // One retry at a time; the page keeps what it shows until it answers.
    if (retrying.current !== null && retrying.current === latest.current) {
      return;
    }
    latest.current += 1;
    const request = latest.current;
    retrying.current = request;
    void run(request).finally(() => {
      if (retrying.current === request) retrying.current = null;
    });
  }, [run]);

  return { state, retry };
}
