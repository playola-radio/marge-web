import type { BuildSummary } from "../../Services/FactoryService";
import { roleClass } from "../../utils/factoryOverview";

/** A build's status: the factory's own while in flight, else its recorded outcome. */
export default function BuildChip({
  build,
}: {
  build: Pick<BuildSummary, "live" | "outcome">;
}) {
  if (build.live) {
    return (
      <span className={`chip ${roleClass(build.live.role)}`}>
        {build.live.label}
      </span>
    );
  }
  if (build.outcome === "finished") {
    return <span className="chip role-complete">Done</span>;
  }
  if (build.outcome === "abandoned") {
    return <span className="chip chip--abandoned">Abandoned</span>;
  }
  return <span className="chip chip--none">No outcome</span>;
}
