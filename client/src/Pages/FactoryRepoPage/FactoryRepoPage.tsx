import { Link, useParams } from "react-router-dom";
import FactoryHeader from "../../Components/FactoryHeader/FactoryHeader";
import {
  Banner,
  ErrorPanel,
  Panel,
} from "../../Components/FactoryPanels/FactoryPanels";
import { ArrowLeftIcon, SearchXIcon } from "../../Components/Icons/Icons";
import GitHubButton from "../../Components/RepoGrid/GitHubButton";
import EndLabel from "../../Components/RepoGrid/EndLabel";
import RepoChecksView from "../../Components/RepoChecks/RepoChecksView";
import { usePolledLoad } from "../../hooks/usePolledLoad";
import { fetchRepos } from "../../Services/FactoryService";
import { ageMs, formatAge, isOutOfDate } from "../../utils/factoryOverview";
import {
  detailLine,
  endLabelOf,
  isNotConnected,
  type ConnectedRepos,
  type ReposData,
} from "../../utils/factoryRepos";
import { NotConnectedPanel } from "../FactoryReposPage/FactoryReposPage";

function Loading({ name, repo }: { name: string; repo: string }) {
  return (
    <>
      <div className="repo__title">
        <h1 className="wordmark factory__heading repo__name">{name}</h1>
        <GitHubButton repo={repo} long />
      </div>
      <div
        className="repo-loading"
        role="status"
        aria-busy="true"
        aria-label="Loading this repo"
      >
        <span className="skeleton repo-loading__meta" />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="repo-loading__card">
            <span className="skeleton repo-loading__mark" />
            <div className="repo-loading__lines">
              <span className="skeleton repo-loading__title" />
              <span className="skeleton repo-loading__text" />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/** On a phone the header has no crumbs, so the name is the heading. */
function PhoneHeading({ name }: { name: string }) {
  return (
    <h1 className="wordmark factory__heading repo__name repo__phone-heading">
      {name}
    </h1>
  );
}

function NotFound({ repo }: { repo: string }) {
  return (
    <Panel
      icon={<SearchXIcon size={28} />}
      title="Not a factory repo"
      text={`${repo} isn't on the factory's list. It may have been removed on the factory machine.`}
    >
      <Link to="/factory/repos" className="outline-link repo__back">
        <ArrowLeftIcon size={16} />
        Back to Repos
      </Link>
    </Panel>
  );
}

function Found({ data, address }: { data: ConnectedRepos; address: string }) {
  const { receivedAt, serverNow } = data;
  const repo = data.repos.find(
    (watched) => watched.repo.toLowerCase() === address.toLowerCase(),
  );
  if (!repo) {
    return (
      <>
        <PhoneHeading name={address.slice(address.indexOf("/") + 1)} />
        <NotFound repo={address} />
      </>
    );
  }
  const name = repo.repo.slice(repo.repo.indexOf("/") + 1);
  const banner = receivedAt !== null && isOutOfDate({ receivedAt, serverNow });

  return (
    <>
      <div className="repo__intro">
        <div className="repo__title">
          <h1 className="wordmark factory__heading repo__name">{name}</h1>
          <EndLabel label={endLabelOf(repo, data.requirements)} chip />
          <GitHubButton repo={repo.repo} long />
        </div>
        <p className="repo__meta">
          <span className="desktop-only">{`${repo.repo} · `}</span>
          {detailLine(repo, serverNow)}
          {receivedAt && (
            <span className="desktop-only">
              {` · Updated ${formatAge(ageMs(serverNow, receivedAt))} ago`}
            </span>
          )}
        </p>
      </div>
      {banner && receivedAt && (
        <Banner
          age={formatAge(ageMs(serverNow, receivedAt))}
          text="These checks are from its last report."
        />
      )}
      <RepoChecksView
        key={repo.repo}
        requirements={data.requirements}
        checks={repo}
        showRerunNote
      />
    </>
  );
}

export default function FactoryRepoPage() {
  const { owner = "", name = "" } = useParams();
  const address = `${owner}/${name}`;
  const { state, retry } = usePolledLoad(fetchRepos, { intervalMs: 30_000 });
  const data: ReposData | null = state.kind === "loaded" ? state.data : null;

  return (
    <div className="factory">
      <FactoryHeader
        crumbs={[
          { label: "Software Factory", to: "/factory" },
          { label: "Repos", to: "/factory/repos" },
          { label: name },
        ]}
        back={{ label: "Repos", to: "/factory/repos" }}
      />
      <main className="factory__body factory__body--repo">
        {state.kind === "loading" ? (
          <Loading name={name} repo={address} />
        ) : data === null ? (
          <>
            <PhoneHeading name={name} />
            <ErrorPanel title="Couldn't load this repo" retry={retry} />
          </>
        ) : isNotConnected(data) ? (
          <>
            <PhoneHeading name={name} />
            <NotConnectedPanel />
          </>
        ) : (
          <Found data={data} address={address} />
        )}
      </main>
    </div>
  );
}
