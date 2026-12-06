import type { Cell } from "../../utils/factoryRepos";
import { CheckIcon, XIcon } from "../Icons/Icons";

/** Met: a green check; Missing: a sun ×; Not checked yet: –. */
export function CellMark({
  cell,
  size = 34,
  label,
}: {
  cell: Cell;
  size?: number;
  label?: string;
}) {
  const icon = Math.round(size * 0.5);
  return (
    <span
      className={`cell-mark cell-mark--${cell}`}
      style={{ width: size, height: size }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {cell === "met" ? (
        <CheckIcon size={icon} />
      ) : cell === "missing" ? (
        <XIcon size={icon} />
      ) : (
        "–"
      )}
    </span>
  );
}
