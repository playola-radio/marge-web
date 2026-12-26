import {
  fetchFactorySnapshot,
  type SnapshotResponse,
} from "../Services/FactoryService";
import { usePolledLoad } from "./usePolledLoad";

export type FactorySnapshotState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "loaded"; data: SnapshotResponse };

export function useFactorySnapshot(): {
  state: FactorySnapshotState;
  retry: () => Promise<void>;
} {
  const { state, retry } = usePolledLoad(fetchFactorySnapshot, {
    intervalMs: 30_000,
  });
  return {
    state: state.kind === "notFound" ? { kind: "error" } : state,
    retry,
  };
}
