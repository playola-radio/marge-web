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
}: {
  requirement: Requirement;
  check: RequirementCheck | null;
  cell: Cell;
}) {
  return (
    <li className={`requirement-item requirement-item--${cell}`}>
      <CellMark cell={cell} size={34} />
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
