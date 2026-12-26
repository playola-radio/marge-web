import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import { clearSession } from "../utils/session";

export type PolledLoadState<T> =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "notFound" }
  | { kind: "loaded"; data: T };

export type PolledLoadOptions<T> = {
  intervalMs: number;
  /** Return false to stop polling after this answer; `retry()` resumes. */
  keepPolling?: (data: T) => boolean;
};

/**
 * Loads on mount, then every `intervalMs` while the tab is visible, and again
 * when it becomes visible. Each request takes a number from one increasing
 * counter and only the newest may set state, so StrictMode, a changed `load`
 * or unmounting never applies a stale answer. The in-flight guard holds that
 * number, so a poll still pending across a hide and show is not sent twice.
 * `retry()` loads at once; its promise settles when that load does and never
 * rejects.
 */
export function usePolledLoad<T>(
  load: () => Promise<T>,
  { intervalMs, keepPolling }: PolledLoadOptions<T>,
): { state: PolledLoadState<T>; retry: () => Promise<void> } {
  const [state, setState] = useState<PolledLoadState<T>>({ kind: "loading" });
  const navigate = useNavigate();
  const location = useLocation();
  const address = useRef(location.pathname + location.search);
  const navigateRef = useRef(navigate);
  const keepPollingRef = useRef(keepPolling);
  const latest = useRef(0);
  const inFlight = useRef<number | null>(null);
  const stopped = useRef(false);

  useEffect(() => {
    address.current = location.pathname + location.search;
    navigateRef.current = navigate;
    keepPollingRef.current = keepPolling;
  });

  const send = useCallback(async () => {
    latest.current += 1;
    const request = latest.current;
    inFlight.current = request;
    try {
      const data = await load();
      if (latest.current !== request) return;
      const keep = keepPollingRef.current;
      if (keep && !keep(data)) stopped.current = true;
      setState({ kind: "loaded", data });
    } catch (error) {
      if (latest.current !== request) return;
      const status = axios.isAxiosError(error)
        ? error.response?.status
        : undefined;
      if (status === 401) {
        clearSession();
        const page = encodeURIComponent(address.current);
        navigateRef.current(`/?redirectTo=${page}`, { replace: true });
        return;
      }
      if (status === 400 || status === 404) {
        stopped.current = true;
        setState({ kind: "notFound" });
      } else {
        setState({ kind: "error" });
      }
    } finally {
      if (inFlight.current === request) inFlight.current = null;
    }
  }, [load]);

  useEffect(() => {
    stopped.current = false;
    setState({ kind: "loading" });
    let interval: ReturnType<typeof setInterval> | undefined;

    const poll = () => {
      if (stopped.current || inFlight.current !== null) return;
      void send();
    };
    const startPolling = () => {
      clearInterval(interval);
      poll();
      interval = setInterval(poll, intervalMs);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        startPolling();
      } else {
        clearInterval(interval);
        interval = undefined;
      }
    };

    if (document.visibilityState === "visible") startPolling();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      // Whatever is still running for this `load` is now stale.
      latest.current += 1;
      inFlight.current = null;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [send, intervalMs]);

  const retry = useCallback(() => {
    stopped.current = false;
    return send();
  }, [send]);

  return { state, retry };
}
