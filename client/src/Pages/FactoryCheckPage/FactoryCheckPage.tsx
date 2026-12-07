import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import axios from "axios";
import FactoryHeader from "../../Components/FactoryHeader/FactoryHeader";
import {
  Banner,
  ErrorPanel,
  Panel,
} from "../../Components/FactoryPanels/FactoryPanels";
import {
  AlertIcon,
  ArrowRightIcon,
  CheckCircleIcon,
  CircleXIcon,
  ClockAlertIcon,
  LoaderIcon,
  LockIcon,
  PencilIcon,
  PlusIcon,
  RefreshIcon,
  SpinnerIcon,
  UnplugIcon,
} from "../../Components/Icons/Icons";
import GitHubButton from "../../Components/RepoGrid/GitHubButton";
import RepoChecksView from "../../Components/RepoChecks/RepoChecksView";
import RequirementItem from "../../Components/RepoChecks/RequirementItem";
import { usePolledLoad } from "../../hooks/usePolledLoad";
import {
  createRepoCheck,
  fetchRepoCheck,
  type RepoCheck,
  type RepoCheckResponse,
  type RepoChecks,
  type Requirement,
} from "../../Services/FactoryService";
import {
  ageMs,
  formatAge,
  isOutOfDate,
  repoName,
} from "../../utils/factoryOverview";
import { detailLine, groupChecks, repoPath } from "../../utils/factoryRepos";
import { clearSession } from "../../utils/session";

const BANNER_TEXT =
  "This check waits for its next report. If none comes within 15 min of sending, the check stops and nothing is added.";

function addPath(repo: string): string {
  return `/factory/repos/add?repo=${repo}`;
}

function Chip({ check }: { check: RepoCheck }) {
  const [kind, label] =
    check.outcome === "checking"
      ? ["checking", "Checking…"]
      : check.outcome === "added"
        ? ["added", "Added"]
        : ["not-added", "Not added"];
  return <span className={`check-chip check-chip--${kind}`}>{label}</span>;
}

/** A coloured card across the page: icon, title, text and its buttons. */
function Summary({
  tone,
  icon,
  title,
  text,
  children,
}: {
  tone: "added" | "not-added" | "no-answer" | "cannot-open";
  icon: ReactNode;
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <section className={`check-summary check-summary--${tone}`}>
      <span className="check-summary__icon" aria-hidden="true">
        {icon}
      </span>
      <div className="check-summary__body">
        <h2 className="check-summary__title">{title}</h2>
        <p className="check-summary__text">{text}</p>
      </div>
      {children && <div className="check-summary__actions">{children}</div>}
    </section>
  );
}

function Waiting({
  check,
  requirements,
  serverNow,
  late,
}: {
  check: RepoCheck;
  requirements: Requirement[];
  serverNow: string;
  late: boolean;
}) {
  const sent = `Sent ${formatAge(ageMs(serverNow, check.sentAt))} ago.`;
  return (
    <>
      <section className="check-waiting">
        <LoaderIcon size={24} className="check-waiting__icon" />
        <div>
          <h2 className="check-waiting__title">{`Checking ${check.repo}…`}</h2>
          <p className="check-waiting__text">
            {late
              ? `${sent} Still waiting for the factory machine to pick it up.`
              : `${sent} The factory machine picks it up on its next report, usually within a minute. This page updates by itself.`}
          </p>
        </div>
      </section>
      <section className="repo-checks__section repo-checks__section--notChecked">
        <h2 className="repo-checks__heading">
          {`Checking ${requirements.length} requirements`}
        </h2>
        <ul className="repo-checks__list">
          {requirements.map((requirement) => (
            <RequirementItem
              key={requirement.id}
              requirement={requirement}
              check={null}
              cell="notChecked"
            />
          ))}
        </ul>
      </section>
    </>
  );
}

/** Counted like RepoChecksView, so the summary agrees with the list under it. */
function count(
  result: RepoChecks,
  requirements: Requirement[],
  cell: "missing" | "met",
): number {
  return groupChecks(result, requirements)[cell].length;
}

function Loading() {
  return (
    <div
      className="check-loading"
      role="status"
      aria-busy="true"
      aria-label="Loading this check"
    >
      <span className="skeleton check-loading__title" />
      <span className="check-loading__card check-loading__card--tall" />
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className="check-loading__card" />
      ))}
    </div>
  );
}

function SendError() {
  return (
    <p className="add-form__send-error check-summary__error" role="alert">
      <AlertIcon size={18} className="add-form__error-icon" />
      Couldn't send. Try again.
    </p>
  );
}

export default function FactoryCheckPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const load = useCallback(() => fetchRepoCheck(id!), [id]);
  const { state, retry } = usePolledLoad(load, {
    intervalMs: 5_000,
    keepPolling: (d: RepoCheckResponse) =>
      d.check.outcome === "checking" || d.check.outcome === "no_answer",
  });
  const [sending, setSending] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  /** The check this page is on; a "Send again" answer applies only if it still is. */
  const currentId = useRef<string | undefined>(id);

  useEffect(() => {
    currentId.current = id;
    setSending(false);
    setSendFailed(false);
    return () => {
      currentId.current = undefined;
    };
  }, [id]);

  const data = state.kind === "loaded" ? state.data : null;
  const check = data?.check ?? null;
  const name = check ? repoName(check.repo) : null;

  async function sendAgain(check: RepoCheck) {
    const from = id;
    setSending(true);
    setSendFailed(false);
    try {
      const next = await createRepoCheck({
        address: check.repo,
        greptileInstalled: check.greptileInstalled,
      });
      if (currentId.current !== from) return;
      navigate(`/factory/repos/checks/${next.id}`);
    } catch (error) {
      if (currentId.current !== from) return;
      const response = axios.isAxiosError(error) ? error.response : undefined;
      const code = (response?.data as { error?: string } | undefined)?.error;
      if (response?.status === 401) {
        clearSession();
        const page = encodeURIComponent(location.pathname + location.search);
        navigate(`/?redirectTo=${page}`, { replace: true });
      } else if (response?.status === 409 && code === "already_watched") {
        navigate(repoPath(check.repo));
      } else {
        setSendFailed(true);
      }
    } finally {
      if (currentId.current === from) setSending(false);
    }
  }

  function body() {
    if (state.kind === "loading") return <Loading />;
    if (state.kind === "notFound") {
      return (
        <Panel
          icon={<UnplugIcon size={28} />}
          title="This check is gone"
          text="Checks are kept for 7 days. Add the repo again to check it now."
        >
          <Link to="/factory/repos/add" className="sun-button check-gone__add">
            <PlusIcon size={18} />
            Add a repo
          </Link>
        </Panel>
      );
    }
    if (!data || !check || !name) {
      return <ErrorPanel title="Couldn't load this check" retry={retry} />;
    }

    const requirements = data.requirements ?? [];
    const { receivedAt, serverNow } = data;
    const late =
      check.outcome === "checking" &&
      receivedAt !== null &&
      isOutOfDate({ receivedAt, serverNow });
    const result = check.result;

    return (
      <>
        <div className="repo__intro">
          <div className="repo__title">
            <h1 className="wordmark factory__heading repo__name">{name}</h1>
            <Chip check={check} />
            {check.outcome !== "cannot_open" && (
              <GitHubButton repo={check.repo} long />
            )}
          </div>
          {result &&
            (check.outcome === "added" || check.outcome === "not_added") && (
              <p className="repo__meta">
                <span className="desktop-only">{`${check.repo} · `}</span>
                {detailLine(result, serverNow)}
              </p>
            )}
        </div>
        {late && receivedAt && (
          <Banner
            age={formatAge(ageMs(serverNow, receivedAt))}
            text={BANNER_TEXT}
          />
        )}
        {check.outcome === "checking" && (
          <Waiting
            check={check}
            requirements={requirements}
            serverNow={serverNow}
            late={late}
          />
        )}
        {check.outcome === "not_added" && result && (
          <>
            <Summary
              tone="not-added"
              icon={<CircleXIcon size={26} />}
              title={`Not added: missing ${count(result, requirements, "missing")} of ${requirements.length} requirements`}
              text="Nothing changed on the factory machine. Fix what's below, then check again."
            >
              <Link to={addPath(check.repo)} className="outline-button">
                <RefreshIcon size={18} />
                Check again
              </Link>
            </Summary>
            <RepoChecksView
              requirements={requirements}
              checks={result}
              showRerunNote={false}
              stepsSubtitle="Do this on GitHub or Greptile yourself. The prompt can't."
            />
          </>
        )}
        {check.outcome === "added" && result && (
          <>
            <Summary
              tone="added"
              icon={<CheckCircleIcon size={26} />}
              title="Added. The factory now builds in this repo."
              text={`It meets all ${count(result, requirements, "met")} requirements on ${result.base}. It shows in Repos from now on.`}
            >
              <Link to={repoPath(check.repo)} className="sun-button">
                <ArrowRightIcon size={18} />
                Open repo
              </Link>
              <Link to="/factory/repos" className="outline-button">
                Back to Repos
              </Link>
            </Summary>
            <RepoChecksView
              requirements={requirements}
              checks={result}
              showRerunNote={false}
            />
          </>
        )}
        {check.outcome === "cannot_open" && (
          <Summary
            tone="cannot-open"
            icon={<LockIcon size={26} />}
            title={`The factory couldn't open ${check.repo}`}
            text="GitHub says there's no such repo, or marge-watson can't see it. Check the address. If the repo is private, give marge-watson access first."
          >
            <Link to={addPath(check.repo)} className="sun-button">
              <PencilIcon size={18} />
              Fix the address
            </Link>
          </Summary>
        )}
        {check.outcome === "no_answer" && (
          <Summary
            tone="no-answer"
            icon={<ClockAlertIcon size={26} />}
            title="No answer from the factory machine"
            text="It didn't report within 15 minutes of you sending this, so the check stopped. Nothing has been added yet; this page updates if it answers later."
          >
            <button
              type="button"
              className="sun-button"
              disabled={sending}
              onClick={() => void sendAgain(check)}
            >
              {sending ? (
                <>
                  <SpinnerIcon size={18} className="spinner" />
                  Sending…
                </>
              ) : (
                <>
                  <RefreshIcon size={18} />
                  Send again
                </>
              )}
            </button>
            {sendFailed && <SendError />}
          </Summary>
        )}
      </>
    );
  }

  return (
    <div className="factory">
      <FactoryHeader
        crumbs={[
          { label: "Software Factory", to: "/factory" },
          { label: "Repos", to: "/factory/repos" },
          { label: `Check · ${name ?? "…"}` },
        ]}
        back={{ label: "Repos", to: "/factory/repos" }}
      />
      <main className="factory__body factory__body--repo">{body()}</main>
    </div>
  );
}
