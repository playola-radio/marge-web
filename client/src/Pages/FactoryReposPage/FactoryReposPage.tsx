import { Link } from "react-router-dom";
import FactoryHeader from "../../Components/FactoryHeader/FactoryHeader";
import {
  Banner,
  ErrorPanel,
  Panel,
} from "../../Components/FactoryPanels/FactoryPanels";
import {
  FactoryIcon,
  PlusIcon,
  UnplugIcon,
} from "../../Components/Icons/Icons";
import RepoGrid from "../../Components/RepoGrid/RepoGrid";
import RepoCard from "../../Components/RepoCard/RepoCard";
import { usePolledLoad } from "../../hooks/usePolledLoad";
import { fetchRepos } from "../../Services/FactoryService";
import { ageMs, formatAge, isOutOfDate } from "../../utils/factoryOverview";
import {
  countLine,
  isNotConnected,
  type ConnectedRepos,
  type ReposData,
} from "../../utils/factoryRepos";

const BANNER_TEXT =
  "These checks are from its last report. A repo you add waits until it reports again.";

export function NotConnectedPanel() {
  return (
    <Panel
      icon={<UnplugIcon size={28} />}
      title="Not connected yet"
      text="The factory machine hasn't sent its first report. Repos and what each one is missing show here once it does."
    />
  );
}

function UpdatedAgo({
  receivedAt,
  serverNow,
}: {
  receivedAt: string;
  serverNow: string;
}) {
  const late = isOutOfDate({ receivedAt, serverNow });
  return (
    <span className={`repos__updated${late ? " repos__updated--late" : ""}`}>
      {`Updated ${formatAge(ageMs(serverNow, receivedAt))} ago`}
    </span>
  );
}

function Loading() {
  return (
    <div
      className="repos-loading"
      role="status"
      aria-busy="true"
      aria-label="Loading the repos"
    >
      {[0, 1, 2, 3, 4].map((row) => (
        <div key={row} className="repos-skeleton">
          <div className="repos-skeleton__name">
            <span
              className="skeleton repos-skeleton__title"
              style={{ width: `${250 + row * 20}px` }}
            />
            <span className="skeleton repos-skeleton__meta" />
          </div>
          <div className="repos-skeleton__cells">
            {[0, 1, 2, 3, 4, 5].map((cell) => (
              <span key={cell} className="skeleton repos-skeleton__cell" />
            ))}
          </div>
          <span className="skeleton repos-skeleton__bar" />
        </div>
      ))}
    </div>
  );
}

function CountLine({
  data,
  banner,
}: {
  data: ConnectedRepos;
  banner: boolean;
}) {
  const counts = countLine(data.repos, data.requirements);
  return (
    <ul
      className={`count-line repos__count${banner ? " repos__count--banner" : ""}`}
    >
      <li className="count-line__item role-complete">
        <span className="count-line__dot" aria-hidden="true" />
        {`All met ${counts.allMet}`}
      </li>
      <li className="count-line__item role-attention">
        <span className="repos__count-sep" aria-hidden="true">
          ·
        </span>
        <span className="count-line__dot" aria-hidden="true" />
        {`Missing something ${counts.missing}`}
      </li>
      <li className="count-line__item repos__count-requirements">
        <span aria-hidden="true">·</span>
        {counts.requirements}
      </li>
    </ul>
  );
}

function Connected({ data }: { data: ConnectedRepos }) {
  const { receivedAt, serverNow } = data;
  const banner = receivedAt !== null && isOutOfDate({ receivedAt, serverNow });

  return (
    <>
      {banner && receivedAt && (
        <Banner
          age={formatAge(ageMs(serverNow, receivedAt))}
          text={BANNER_TEXT}
        />
      )}
      {data.repos.length === 0 ? (
        <Panel
          icon={<FactoryIcon size={28} />}
          title="No factory repos yet"
          text="Add a repo to have the factory check it and start building there."
        />
      ) : (
        <>
          <CountLine data={data} banner={banner} />
          <div className="repos__grid">
            <RepoGrid
              requirements={data.requirements}
              repos={data.repos}
              serverNow={serverNow}
            />
          </div>
          <ul className="repos__cards">
            {data.repos.map((repo) => (
              <RepoCard
                key={repo.repo}
                repo={repo}
                requirements={data.requirements}
                serverNow={serverNow}
              />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export default function FactoryReposPage() {
  const { state, retry } = usePolledLoad(fetchRepos, { intervalMs: 30_000 });
  const data: ReposData | null = state.kind === "loaded" ? state.data : null;
  const connected = data !== null && !isNotConnected(data) ? data : null;

  return (
    <div className="factory">
      <FactoryHeader
        crumbs={[
          { label: "Software Factory", to: "/factory" },
          { label: "Repos" },
        ]}
        back={{ label: "Factory", to: "/factory" }}
      />
      <main className="factory__body factory__body--repos">
        <div className="repos__intro">
          <div className="repos__heading">
            <h1 className="wordmark factory__heading">Repos</h1>
            <p className="repos__subtitle desktop-only">
              Where the factory builds, and what each repo still needs
            </p>
          </div>
          {connected && (
            <div className="repos__actions">
              {connected.receivedAt && (
                <UpdatedAgo
                  receivedAt={connected.receivedAt}
                  serverNow={connected.serverNow}
                />
              )}
              <Link to="/factory/repos/add" className="sun-button">
                <PlusIcon size={18} />
                Add repo
              </Link>
            </div>
          )}
        </div>
        {state.kind === "loading" ? (
          <Loading />
        ) : connected ? (
          <Connected data={connected} />
        ) : data ? (
          <NotConnectedPanel />
        ) : (
          <ErrorPanel title="Couldn't load the repos" retry={retry} />
        )}
      </main>
    </div>
  );
}
