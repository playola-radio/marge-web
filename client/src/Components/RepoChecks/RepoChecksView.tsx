import type { Requirement, RepoChecks } from "../../Services/FactoryService";
import { groupChecks, type CheckItem } from "../../utils/factoryRepos";
import RequirementItem from "./RequirementItem";
import StepsPanel from "./StepsPanel";
import FixPromptPanel from "./FixPromptPanel";

function Section({
  kind,
  heading,
  items,
}: {
  kind: "missing" | "met" | "notChecked";
  heading: string;
  items: CheckItem[];
}) {
  if (items.length === 0) return null;
  return (
    <section className={`repo-checks__section repo-checks__section--${kind}`}>
      <h2 className="repo-checks__heading">{heading}</h2>
      <ul className="repo-checks__list">
        {items.map(({ requirement, check }) => (
          <RequirementItem
            key={requirement.id}
            requirement={requirement}
            check={check}
            cell={kind}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * A repo's checks: what's missing, then (a right column on desktop, after the
 * missing list on a phone) the steps and the fix prompt, then what's met and
 * what isn't checked yet.
 */
export default function RepoChecksView({
  requirements,
  checks,
  showRerunNote,
}: {
  requirements: Requirement[];
  checks: RepoChecks;
  showRerunNote: boolean;
}) {
  const groups = groupChecks(checks, requirements);
  const total = requirements.length;
  const hasStep = groups.missing.some(
    (item) => item.requirement.scope === "github" && item.check?.step,
  );
  const inRepo = groups.missing.filter(
    (item) => item.requirement.scope === "repo",
  ).length;
  const prompt = inRepo > 0 && checks.fixPrompt ? checks.fixPrompt : null;
  const hasSide = hasStep || prompt !== null;

  return (
    <div className={`repo-checks${hasSide ? " repo-checks--side" : ""}`}>
      <div className="repo-checks__main">
        <Section
          kind="missing"
          heading={`Missing · ${groups.missing.length} of ${total}`}
          items={groups.missing}
        />
        <Section
          kind="met"
          heading={`Met · ${groups.met.length} of ${total}`}
          items={groups.met}
        />
        <Section
          kind="notChecked"
          heading="Not checked yet"
          items={groups.notChecked}
        />
      </div>
      {hasSide ? (
        <aside className="repo-checks__side">
          <StepsPanel
            subtitle="Do this on GitHub yourself. The prompt can't."
            items={groups.missing}
          />
          {prompt !== null ? (
            <FixPromptPanel
              base={checks.base}
              count={inRepo}
              prompt={prompt}
              showRerunNote={showRerunNote}
            />
          ) : null}
        </aside>
      ) : null}
    </div>
  );
}
