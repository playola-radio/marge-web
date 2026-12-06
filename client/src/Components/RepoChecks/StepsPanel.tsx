import type { CheckItem } from "../../utils/factoryRepos";
import { ArrowUpRightIcon } from "../Icons/Icons";

/** One numbered step per failing GitHub check; nothing when there are none. */
export default function StepsPanel({
  subtitle,
  items,
}: {
  subtitle: string;
  items: CheckItem[];
}) {
  const steps = items.flatMap((item) =>
    item.requirement.scope === "github" && item.check?.step
      ? [item.check.step]
      : [],
  );
  if (steps.length === 0) return null;
  return (
    <section className="side-panel" aria-labelledby="steps-for-you">
      <h2 id="steps-for-you" className="side-panel__title">
        Steps for you
      </h2>
      <p className="side-panel__text">{subtitle}</p>
      <ol className="steps">
        {steps.map((step, index) => (
          <li key={`${index}-${step.title}`} className="steps__item">
            <span className="steps__number" aria-hidden="true">
              {index + 1}
            </span>
            <div className="steps__body">
              <p className="steps__title">{step.title}</p>
              <p className="steps__text">{step.text}</p>
              <a
                className="outline-link"
                href={step.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {step.linkLabel}
                <ArrowUpRightIcon size={14} />
              </a>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
