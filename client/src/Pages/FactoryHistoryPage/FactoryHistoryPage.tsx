import FactoryHeader from "../../Components/FactoryHeader/FactoryHeader";
import {
  Banner,
  ErrorPanel,
  Panel,
} from "../../Components/FactoryPanels/FactoryPanels";
import HistoryRow from "../../Components/HistoryRow/HistoryRow";
import { HistoryIcon } from "../../Components/Icons/Icons";
import { useLoadOnce } from "../../hooks/useLoadOnce";
import {
  fetchBuilds,
  type BuildSummary,
  type BuildsResponse,
} from "../../Services/FactoryService";
import { ageMs, formatAge, isOutOfDate } from "../../utils/factoryOverview";

function Loading() {
  return (
    <div
      className="history__loading"
      role="status"
      aria-busy="true"
      aria-label="Loading the history"
    >
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <div key={i} className="history-skeleton">
          <span className="skeleton history-skeleton__chip" />
          <span className="skeleton history-skeleton__title" />
          <span className="skeleton history-skeleton__prs" />
          <span className="skeleton history-skeleton__started" />
          <span className="skeleton history-skeleton__took" />
        </div>
      ))}
    </div>
  );
}

function Group({ title, builds }: { title: string; builds: BuildSummary[] }) {
  if (builds.length === 0) return null;
  return (
    <>
      <h2 className="history__group">{title}</h2>
      <ul className="history-list">
        {builds.map((build) => (
          <HistoryRow key={build.runId} build={build} />
        ))}
      </ul>
    </>
  );
}

function Loaded({ data }: { data: BuildsResponse }) {
  const { snapshotReceivedAt: receivedAt, serverNow } = data;
  const outOfDate = isOutOfDate({ receivedAt, serverNow });
  const empty = data.inFlight.length === 0 && data.ended.length === 0;

  return (
    <>
      {outOfDate && receivedAt && (
        <Banner age={formatAge(ageMs(serverNow, receivedAt))} />
      )}
      {empty ? (
        <Panel
          icon={<HistoryIcon size={28} />}
          title="No builds recorded"
          text="A build appears here once the factory reports it."
        />
      ) : (
        <div className="history__content">
          <div className="history-list__head desktop-only" aria-hidden="true">
            <span>Status</span>
            <span>Design</span>
            <span>Pull requests</span>
            <span>Started</span>
            <span>Took</span>
          </div>
          <Group title="In flight" builds={data.inFlight} />
          <Group title="Ended" builds={data.ended} />
          {data.truncated && (
            <p className="history__cap">
              Showing the 100 most recent ended builds.
            </p>
          )}
        </div>
      )}
    </>
  );
}

export default function FactoryHistoryPage() {
  const { state, retry } = useLoadOnce(fetchBuilds);

  return (
    <div className="factory">
      <FactoryHeader
        crumbs={[
          { label: "Software Factory", to: "/factory" },
          { label: "History" },
        ]}
        back={{ label: "Factory", to: "/factory" }}
      />
      <main className="factory__body factory__body--history">
        <div className="history__intro">
          <h1 className="wordmark factory__heading">History</h1>
          <p className="history__subtitle">Builds the factory has reported</p>
        </div>
        {state.kind === "loaded" ? (
          <Loaded data={state.data} />
        ) : state.kind === "loading" ? (
          <Loading />
        ) : (
          <ErrorPanel title="Couldn't load the history" retry={retry} />
        )}
      </main>
    </div>
  );
}
