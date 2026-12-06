import { useCallback, useEffect, useRef, useState } from "react";

export type CopyStatus = "idle" | "copied" | "failed";

const LABELS: Record<CopyStatus, string> = {
  idle: "Copy prompt",
  copied: "Copied",
  failed: "Couldn't copy",
};

const SHOW_MS = 3_000;

/** Copies text to the clipboard and says how it went for 3 s. */
export function useCopy(): {
  copy: (text: string) => void;
  status: CopyStatus;
  label: string;
} {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  const show = useCallback((next: CopyStatus) => {
    if (!mounted.current) return;
    clearTimeout(timer.current);
    setStatus(next);
    timer.current = setTimeout(() => setStatus("idle"), SHOW_MS);
  }, []);

  const copy = useCallback(
    (text: string) => {
      let writing: Promise<void>;
      try {
        writing = navigator.clipboard.writeText(text);
      } catch {
        writing = Promise.reject(new Error("no clipboard"));
      }
      writing.then(
        () => show("copied"),
        () => show("failed"),
      );
    },
    [show],
  );

  return { copy, status, label: LABELS[status] };
}
