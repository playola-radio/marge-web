import type { EndLabel as EndLabelValue } from "../../utils/factoryRepos";

/** "N missing" (a sun chip), "All met" (green) or "Not checked yet" (grey). */
export default function EndLabel({
  label,
  chip = false,
}: {
  label: EndLabelValue;
  chip?: boolean;
}) {
  return (
    <span
      className={`end-label end-label--${label.kind}${chip ? " end-label--chip" : ""}`}
    >
      {label.label}
    </span>
  );
}
