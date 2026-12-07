import { outcomeLabel } from "./repoChecks";

test("each outcome's label, with the missing count on not added", () => {
  expect(outcomeLabel("checking", 0)).toBe("Checking…");
  expect(outcomeLabel("added", 0)).toBe("Added");
  expect(outcomeLabel("not_added", 3)).toBe("Not added · 3 missing");
  expect(outcomeLabel("cannot_open", 0)).toBe("Couldn't open");
  expect(outcomeLabel("no_answer", 0)).toBe("No answer");
});
