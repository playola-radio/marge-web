import { useCallback } from "react";
import { Link, useParams } from "react-router-dom";
import BuildChip from "../../Components/BuildChip/BuildChip";
import FactoryHeader, {
  type Crumb,
} from "../../Components/FactoryHeader/FactoryHeader";
import {
  Banner,
  ErrorPanel,
  Panel,
} from "../../Components/FactoryPanels/FactoryPanels";
import { SearchXIcon } from "../../Components/Icons/Icons";
import { usePolledLoad } from "../../hooks/usePolledLoad";
import {
  fetchBuild,
  type BuildDetail,
  type BuildEvent,
  type BuildResponse,
} from "../../Services/FactoryService";
import {
  PR_OUTCOME_LABELS,
  formatEventType,
  formatStarted,
  formatTime,
  formatTook,
  groupByDay,
  pillClass,
} from "../../utils/factoryHistory";
import { ageMs, formatAge, isOutOfDate } from "../../utils/factoryOverview";
import AnswerSection from "./AnswerSection";

const BASE_CRUMBS: Crumb[] = [
  { label: "Software Factory", to: "/factory" },
  { label: "History", to: "/factory/history" },
];

function ExternalLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      className="build-pr__link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${label}, opens in a new tab`}
    >
      {label}
      <span aria-hidden="true"> ↗</span>
    </a>
  );
}

function PullRequestRow({ pr }: { pr: BuildDetail["prs"][number] }) {
  let link = null;
  let note = null;
  if (pr.pullRequest) {
    link = (
      <ExternalLink
        href={pr.pullRequest.url}
        label={`#${pr.pullRequest.number} on GitHub`}
      />
    );
  } else if (pr.searchUrl) {
    link = <ExternalLink href={pr.searchUrl} label="Find on GitHub" />;
    note = "No link stored · searches branch across attempts";
  } else if (pr.outcome !== "not_opened") {
    note = "No link stored";
  }
  return (
    <li className="build-pr">
      <span className="build-pr__position">{`PR ${pr.position}`}</span>
      <span className={pillClass(pr)}>{PR_OUTCOME_LABELS[pr.outcome]}</span>
      {link}
      {note && <span className="build-pr__note">{note}</span>}
    </li>
  );
}

function PullRequests({ prs }: { prs: BuildDetail["prs"] }) {
  return (
    <section className="build-page__prs" aria-labelledby="build-prs-heading">
      <h2 id="build-prs-heading" className="build-page__section">
        Pull requests
      </h2>
      {prs.length === 0 ? (
        <p className="build-page__empty">No pull requests recorded.</p>
      ) : (
        <ul className="build-pr-list" aria-label="Pull requests">
          {prs.map((pr) => (
            <PullRequestRow key={pr.position} pr={pr} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Timeline({ events }: { events: BuildEvent[] }) {
  return (
    <section className="build-page__timeline" aria-labelledby="build-timeline">
      <h2 id="build-timeline" className="build-page__section">
        Timeline
      </h2>
      {groupByDay(events).map((day) => (
        <div key={day.key} className="timeline-day">
          <h3 className="timeline-day__heading">{day.day}</h3>
          <ul className="timeline-day__events">
            {day.events.map((event) => (
              <li key={event.id} className="timeline-event">
                <span className="timeline-event__time">
                  {formatTime(event.at)}
                </span>
                <span
                  className={`timeline-event__scope${event.pr === null ? " timeline-event__scope--build" : ""}`}
                >
                  {event.pr === null ? "Build" : `PR ${event.pr}`}
                </span>
                <span className="timeline-event__type">
                  {formatEventType(event.type)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Loaded({ data, onSent }: { data: BuildResponse; onSent: () => void }) {
  const { build, snapshotReceivedAt: receivedAt, serverNow } = data;
  const outOfDate =
    build.live !== null && isOutOfDate({ receivedAt, serverNow });
  const took = build.live ? formatTook(build) : `Took ${formatTook(build)}`;

  return (
    <>
      {outOfDate && receivedAt && (
        <Banner age={formatAge(ageMs(serverNow, receivedAt))} />
      )}
      <div className="build-page__intro">
        <div className="build-page__title">
          <h1 className="wordmark build-page__heading">{build.title}</h1>
          <BuildChip build={build} />
        </div>
        <p className="build-page__meta" data-testid="build-meta">
          <span className="build-page__repo">{build.repo}</span>
          <span className="build-page__when">
            <span className="build-page__dot" aria-hidden="true">
              {" · "}
            </span>
            {`Started ${formatStarted(build.startedAt)} · ${took}`}
          </span>
        </p>
        {build.live && build.live.reason !== "" && (
          <p className="build-page__reason" data-testid="build-reason">
            {build.live.reason}
          </p>
        )}
      </div>
      <AnswerSection
        runId={build.runId}
        live={build.live}
        answers={data.answers}
        onSent={onSent}
      />
      <div className="build-page__columns">
        <PullRequests prs={build.prs} />
        <Timeline events={data.events} />
      </div>
    </>
  );
}

function Loading() {
  return (
    <div
      className="build-page__loading"
      role="status"
      aria-busy="true"
      aria-label="Loading the build"
    >
      <span className="skeleton build-skeleton__title" />
      <span className="skeleton build-skeleton__meta" />
      <div className="build-page__columns">
        <div className="build-skeleton__prs">
          <span className="skeleton build-skeleton__label" />
          {[0, 1, 2].map((i) => (
            <span key={i} className="skeleton build-skeleton__pr" />
          ))}
        </div>
        <div className="build-skeleton__events">
          <span className="skeleton build-skeleton__label" />
          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <span key={i} className="skeleton build-skeleton__event" />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function FactoryBuildPage() {
  const { runId = "" } = useParams();
  const load = useCallback(() => fetchBuild(runId), [runId]);
  const { state, retry } = usePolledLoad(load, {
    intervalMs: 5_000,
    keepPolling: (d: BuildResponse) =>
      d.answers.some((a) => a.status === "sending"),
  });

  const crumbs =
    state.kind === "loaded"
      ? [...BASE_CRUMBS, { label: state.data.build.title }]
      : BASE_CRUMBS;

  return (
    <div className="factory">
      <FactoryHeader
        crumbs={crumbs}
        back={{ label: "History", to: "/factory/history" }}
      />
      <main className="factory__body factory__body--build">
        {state.kind === "loaded" ? (
          <Loaded data={state.data} onSent={retry} />
        ) : state.kind === "loading" ? (
          <Loading />
        ) : state.kind === "notFound" ? (
          <Panel
            icon={<SearchXIcon size={28} />}
            title="No such build"
            text="The factory hasn't reported a build at this address."
          >
            <Link
              className="overview__retry overview__retry--quiet"
              to="/factory/history"
            >
              All builds
            </Link>
          </Panel>
        ) : (
          <ErrorPanel title="Couldn't load this build" retry={retry} />
        )}
      </main>
    </div>
  );
}
