import type {
  BuildEvent,
  BuildSummary,
  PullRequestOutcome,
} from "../Services/FactoryService";
import { formatAge } from "./factoryOverview";

// Times are shown in the browser's own zone, without a year (Design decision 13).
const STARTED = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const DAY = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});
const TIME = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
});
const YEAR = new Intl.DateTimeFormat("en-US", { year: "numeric" });

export function formatStarted(iso: string): string {
  return STARTED.format(new Date(iso));
}

export function formatDay(iso: string): string {
  return DAY.format(new Date(iso));
}

export function formatTime(iso: string): string {
  return TIME.format(new Date(iso));
}

/** From the first recorded event to the last; never to "now". */
export function formatTook(
  build: Pick<BuildSummary, "startedAt" | "lastEventAt" | "live">,
): string {
  const took = formatAge(
    Date.parse(build.lastEventAt) - Date.parse(build.startedAt),
  );
  return build.live ? `${took} so far` : took;
}

/** The factory's own words, with a capital first letter and "PR" in capitals. */
export function formatEventType(type: string): string {
  const capitalised = type.charAt(0).toUpperCase() + type.slice(1);
  return capitalised.replace(/\bpr\b/gi, "PR");
}

export type EventDay = { key: string; day: string; events: BuildEvent[] };

/** Consecutive events on the same local day (and year), in the order sent. */
export function groupByDay(events: BuildEvent[]): EventDay[] {
  const days: EventDay[] = [];
  for (const event of events) {
    const day = formatDay(event.at);
    const key = `${YEAR.format(new Date(event.at))} ${day}`;
    const last = days[days.length - 1];
    if (last && last.key === key) last.events.push(event);
    else days.push({ key, day, events: [event] });
  }
  return days;
}

export const PR_OUTCOME_LABELS: Record<PullRequestOutcome, string> = {
  merged: "Merged",
  closed: "Closed",
  opened: "Opened",
  not_opened: "Not opened",
};

/** The pill's classes for a pull request's outcome: `pill pill--not-opened`. */
export function pillClass(pr: { outcome: PullRequestOutcome }): string {
  return `pill pill--${pr.outcome.replace("_", "-")}`;
}
