import type { CheckOutcome } from "../Services/FactoryService";

/** How a check's outcome reads in a list of recent checks. */
export function outcomeLabel(outcome: CheckOutcome, missing: number): string {
  switch (outcome) {
    case "checking":
      return "Checking…";
    case "added":
      return "Added";
    case "not_added":
      return `Not added · ${missing} missing`;
    case "cannot_open":
      return "Couldn't open";
    case "no_answer":
      return "No answer";
  }
}
