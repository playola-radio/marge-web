import { githubUrl } from "../../utils/factoryRepos";
import { ArrowUpRightIcon, GitHubIcon } from "../Icons/Icons";

/** "GitHub ↗": opens the repo on GitHub in a new tab. */
export default function GitHubButton({
  repo,
  long = false,
  className = "",
}: {
  repo: string;
  /** "Open on GitHub" on desktop ("GitHub" on a phone) instead of "GitHub". */
  long?: boolean;
  className?: string;
}) {
  return (
    <a
      className={`github-button ${className}`.trim()}
      href={githubUrl(repo)}
      target="_blank"
      rel="noopener noreferrer"
    >
      <GitHubIcon size={16} />
      {long ? (
        <>
          <span className="desktop-only">Open on GitHub</span>
          <span className="mobile-only">GitHub</span>
        </>
      ) : (
        "GitHub"
      )}
      <ArrowUpRightIcon size={14} />
    </a>
  );
}
