import { Fragment, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { readSession } from "../../utils/session";
import SignOutButton from "../SignOutButton/SignOutButton";
import { ArrowLeftIcon } from "../Icons/Icons";

export type Crumb = { label: string; to?: string };

type Props = {
  /** The crumbs after "← marge" on a desktop. */
  crumbs?: Crumb[];
  /** On a phone, the one link back up, in place of "← marge". */
  back?: { label: string; to: string };
  /** Shown after the last crumb on a desktop (e.g. the PR a page is about). */
  trailing?: ReactNode;
  /** Extra classes for the header element. */
  className?: string;
};

function Separator() {
  return (
    <span className="factory__separator desktop-only" aria-hidden="true">
      /
    </span>
  );
}

/** The header the factory pages share: crumbs, the email and Sign out. */
export default function FactoryHeader({
  crumbs,
  back,
  trailing,
  className,
}: Props) {
  const email = readSession()?.email;

  return (
    <header
      className={className ? `factory__header ${className}` : "factory__header"}
    >
      {crumbs && back ? (
        <nav className="factory__crumbs factory__crumbs--trail">
          <Link to="/home" className="back-link desktop-only">
            <ArrowLeftIcon size={20} />
            <span className="wordmark back-link__wordmark">marge</span>
          </Link>
          <Link to={back.to} className="back-link factory__phone-back">
            <ArrowLeftIcon size={20} />
            <span className="wordmark back-link__wordmark">{back.label}</span>
          </Link>
          {crumbs.map((crumb) => (
            <Fragment key={crumb.label}>
              <Separator />
              {crumb.to ? (
                <Link
                  to={crumb.to}
                  className="factory__crumb factory__crumb--link desktop-only"
                >
                  {crumb.label}
                </Link>
              ) : (
                <span className="factory__crumb factory__crumb--here desktop-only">
                  {crumb.label}
                </span>
              )}
            </Fragment>
          ))}
          {trailing}
        </nav>
      ) : (
        <div className="factory__crumbs">
          <Link to="/home" className="back-link">
            <ArrowLeftIcon size={20} />
            <span className="wordmark back-link__wordmark">marge</span>
          </Link>
          <Separator />
          <span className="factory__crumb desktop-only">Software Factory</span>
        </div>
      )}
      <div className="factory__account">
        <span className="signed-in-email desktop-only">{email}</span>
        <SignOutButton />
      </div>
    </header>
  );
}
