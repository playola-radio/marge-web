import type {
  Requirement,
  RequirementCheck,
} from "../../Services/FactoryService";
import { kindOf, type Cell } from "../../utils/factoryRepos";
import { CellMark } from "./CellMark";

export default function RequirementItem({
  requirement,
  check,
  cell,
  mark = true,
}: {
  requirement: Requirement;
  check: RequirementCheck | null;
  cell: Cell;
  /** False for a plain list of what is checked, with no met or missing mark. */
  mark?: boolean;
}) {
  return (
    <li
      className={
        mark
          ? `requirement-item requirement-item--${cell}`
          : "requirement-item requirement-item--plain"
      }
    >
      {mark && <CellMark cell={cell} size={34} />}
      <div className="requirement-item__body">
        <p className="requirement-item__head">
          <span className="requirement-item__title">{requirement.title}</span>
          <span className={`kind-tag kind-tag--${requirement.scope}`}>
            {kindOf(requirement)}
          </span>
        </p>
        <p className="requirement-item__description">
          {requirement.description}
        </p>
        {cell === "missing" && check?.detail ? (
          <p className="requirement-item__reason">{check.detail}</p>
        ) : null}
      </div>
    </li>
  );
}
