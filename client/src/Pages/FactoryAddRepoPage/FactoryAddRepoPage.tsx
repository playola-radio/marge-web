import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import axios from "axios";
import FactoryHeader from "../../Components/FactoryHeader/FactoryHeader";
import {
  ErrorPanel,
  Panel,
} from "../../Components/FactoryPanels/FactoryPanels";
import {
  AlertIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  CircleXIcon,
  ClockAlertIcon,
  GitHubIcon,
  LoaderIcon,
  SearchCheckIcon,
  SpinnerIcon,
  UnplugIcon,
} from "../../Components/Icons/Icons";
import RequirementItem from "../../Components/RepoChecks/RequirementItem";
import { usePolledLoad } from "../../hooks/usePolledLoad";
import {
  createRepoCheck,
  fetchRepos,
  type CheckOutcome,
  type RecentCheck,
  type Requirement,
} from "../../Services/FactoryService";
import { ageMs, repoName } from "../../utils/factoryOverview";
import {
  formatDaysAge,
  isNotConnected,
  repoPath,
  type ReposData,
} from "../../utils/factoryRepos";
import { parseRepoAddress } from "../../utils/repoAddress";
import { clearSession } from "../../utils/session";

const BAD_ADDRESS = "Use github.com/owner/name or owner/name.";
const HINT =
  "Paste the address from GitHub, or type owner/name. The factory uses develop if the repo has one, else its default branch.";

type FieldError = { kind: "bad" } | { kind: "watched"; repo: string } | null;

function OutcomeIcon({ outcome }: { outcome: CheckOutcome }) {
  switch (outcome) {
    case "checking":
      return <LoaderIcon size={20} />;
    case "added":
      return <CheckCircleIcon size={20} />;
    case "no_answer":
      return <ClockAlertIcon size={20} />;
    default:
      return <CircleXIcon size={20} />;
  }
}

function outcomeLabel(outcome: CheckOutcome, missing: number): string {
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

function RecentChecks({
  checks,
  serverNow,
}: {
  checks: RecentCheck[];
  serverNow: string;
}) {
  return (
    <section className="add-card recent-checks" aria-labelledby="recent-checks">
      <h2 id="recent-checks" className="add-card__title">
        Recent checks
      </h2>
      <ul className="recent-checks__list">
        {checks.map((check) => (
          <li key={check.id}>
            <Link
              to={`/factory/repos/checks/${check.id}`}
              className={`recent-check recent-check--${check.outcome}`}
            >
              <span className="recent-check__icon" aria-hidden="true">
                <OutcomeIcon outcome={check.outcome} />
              </span>
              <span className="recent-check__text">
                <span className="recent-check__name">
                  {repoName(check.repo)}
                </span>
                <span className="recent-check__label">
                  {outcomeLabel(check.outcome, check.missing)}
                </span>
              </span>
              <span className="recent-check__age">
                {`${formatDaysAge(ageMs(serverNow, check.sentAt))} ago`}
              </span>
              <ChevronRightIcon size={18} className="recent-check__chevron" />
            </Link>
          </li>
        ))}
      </ul>
      <p className="recent-checks__note">Checks are kept for 7 days.</p>
    </section>
  );
}

function WhatIsChecked({ requirements }: { requirements: Requirement[] }) {
  return (
    <section className="add-card add-side" aria-labelledby="what-is-checked">
      <h2 id="what-is-checked" className="add-card__title">
        What the factory checks
      </h2>
      <p className="add-side__text">
        {`${requirements.length} requirements. A repo needs all of them to be added.`}
      </p>
      <ul className="add-side__list">
        {requirements.map((requirement) => (
          <RequirementItem
            key={requirement.id}
            requirement={requirement}
            check={null}
            cell="notChecked"
            mark={false}
          />
        ))}
      </ul>
    </section>
  );
}

function Loading() {
  return (
    <div
      className="add-layout"
      role="status"
      aria-busy="true"
      aria-label="Loading the form"
    >
      <div className="add-card add-form skeleton-card">
        <span className="skeleton" style={{ width: "120px", height: "16px" }} />
        <span className="skeleton" style={{ height: "52px" }} />
        <span className="skeleton" style={{ width: "70%", height: "14px" }} />
        <span className="skeleton" style={{ width: "60%", height: "36px" }} />
        <span className="skeleton" style={{ width: "160px", height: "48px" }} />
      </div>
      <div className="add-card add-side skeleton-card skeleton-card--tall">
        <span className="skeleton" style={{ width: "60%", height: "20px" }} />
        <span className="skeleton" style={{ width: "85%", height: "14px" }} />
        {[0, 1, 2, 3, 4].map((row) => (
          <span key={row} className="skeleton" style={{ height: "48px" }} />
        ))}
      </div>
    </div>
  );
}

export default function FactoryAddRepoPage() {
  const { state, retry } = usePolledLoad(fetchRepos, { intervalMs: 30_000 });
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [address, setAddress] = useState(() => searchParams.get("repo") ?? "");
  const [greptileInstalled, setGreptileInstalled] = useState(false);
  const [fieldError, setFieldError] = useState<FieldError>(null);
  const [sendFailed, setSendFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const data: ReposData | null = state.kind === "loaded" ? state.data : null;
  const connected = data !== null && !isNotConnected(data) ? data : null;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!connected || sending || address.trim() === "") return;
    setSendFailed(false);
    const repo = parseRepoAddress(address);
    if (repo === null) {
      setFieldError({ kind: "bad" });
      return;
    }
    const lower = repo.toLowerCase();
    if (connected.repos.some((r) => r.repo.toLowerCase() === lower)) {
      setFieldError({ kind: "watched", repo });
      return;
    }
    setFieldError(null);
    setSending(true);
    try {
      const check = await createRepoCheck({ address, greptileInstalled });
      if (!mounted.current) return;
      navigate(`/factory/repos/checks/${check.id}`);
    } catch (error) {
      if (!mounted.current) return;
      const response = axios.isAxiosError(error) ? error.response : undefined;
      const code = (response?.data as { error?: string } | undefined)?.error;
      if (response?.status === 401) {
        clearSession();
        const page = encodeURIComponent(location.pathname + location.search);
        navigate(`/?redirectTo=${page}`, { replace: true });
      } else if (response?.status === 400) {
        setFieldError({ kind: "bad" });
      } else if (response?.status === 409 && code === "already_watched") {
        setFieldError({ kind: "watched", repo });
      } else if (response?.status === 409 && code === "not_connected") {
        retry();
      } else {
        setSendFailed(true);
      }
    } finally {
      if (mounted.current) setSending(false);
    }
  }

  const form = connected && (
    <form className="add-card add-form" onSubmit={onSubmit} noValidate>
      <label htmlFor="repo-address" className="add-form__label">
        GitHub repo
      </label>
      <div
        className={`add-form__field${fieldError ? " add-form__field--error" : ""}`}
      >
        <GitHubIcon size={20} className="add-form__field-icon" />
        <input
          id="repo-address"
          type="text"
          className="add-form__input"
          placeholder="github.com/owner/name"
          autoComplete="off"
          spellCheck={false}
          value={address}
          aria-invalid={fieldError ? true : undefined}
          aria-describedby="repo-address-note"
          onChange={(event) => {
            setAddress(event.target.value);
            setFieldError(null);
            setSendFailed(false);
          }}
        />
      </div>
      {fieldError ? (
        <p id="repo-address-note" className="add-form__error" role="alert">
          <AlertIcon size={18} className="add-form__error-icon" />
          <span>
            {fieldError.kind === "bad"
              ? BAD_ADDRESS
              : `${fieldError.repo} is already a factory repo.`}
            {fieldError.kind === "watched" && (
              <>
                {" "}
                <Link to={repoPath(fieldError.repo)} className="add-form__open">
                  Open it
                </Link>
              </>
            )}
          </span>
        </p>
      ) : (
        <p id="repo-address-note" className="add-form__hint">
          {HINT}
        </p>
      )}
      <label className="add-form__check">
        <input
          type="checkbox"
          className="add-form__checkbox"
          checked={greptileInstalled}
          onChange={(event) => setGreptileInstalled(event.target.checked)}
        />
        <span className="add-form__check-text">
          <span className="add-form__check-title">
            Greptile is installed on this repo
          </span>
          <span className="add-form__check-note">
            The factory can't see Greptile until it has reviewed a pull request
            there, so it takes your word for it.
          </span>
        </span>
      </label>
      <div className="add-form__actions">
        <button
          type="submit"
          className="sun-button add-form__submit"
          disabled={sending || address.trim() === ""}
        >
          {sending ? (
            <>
              <SpinnerIcon size={18} className="spinner" />
              Sending…
            </>
          ) : (
            <>
              <SearchCheckIcon size={18} />
              Check repo
            </>
          )}
        </button>
        <p className="add-form__note">
          Nothing is added unless it meets every requirement.
        </p>
      </div>
      {sendFailed && (
        <p className="add-form__send-error" role="alert">
          <AlertIcon size={18} className="add-form__error-icon" />
          Couldn't send. Try again.
        </p>
      )}
    </form>
  );

  return (
    <div className="factory">
      <FactoryHeader
        crumbs={[
          { label: "Software Factory", to: "/factory" },
          { label: "Repos", to: "/factory/repos" },
          { label: "Add repo" },
        ]}
        back={{ label: "Repos", to: "/factory/repos" }}
      />
      <main className="factory__body factory__body--add">
        <div className="repos__heading">
          <h1 className="wordmark factory__heading">Add a repo</h1>
          <p className="repos__subtitle">
            The factory checks the repo against its requirements and starts
            building in it only if it meets them all.
          </p>
        </div>
        {state.kind === "loading" ? (
          <Loading />
        ) : connected ? (
          <div className="add-layout">
            {form}
            <WhatIsChecked requirements={connected.requirements} />
            {connected.recentChecks.length > 0 && (
              <RecentChecks
                checks={connected.recentChecks}
                serverNow={connected.serverNow}
              />
            )}
          </div>
        ) : data ? (
          <Panel
            icon={<UnplugIcon size={28} />}
            title="Not connected yet"
            text="The factory machine hasn't sent its first report, so there's nothing to check a repo with yet."
          />
        ) : (
          <ErrorPanel title="Couldn't load" retry={retry} />
        )}
      </main>
    </div>
  );
}
