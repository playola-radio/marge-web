import type { ReactNode } from "react";
import { RefreshIcon, TriangleAlertIcon, WifiOffIcon } from "../Icons/Icons";

export function Panel({
  icon,
  title,
  text,
  className = "",
  children,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section className={`empty-panel overview__panel ${className}`.trim()}>
      <span className="overview__panel-icon" aria-hidden="true">
        {icon}
      </span>
      <h2 className="wordmark empty-panel__title overview__panel-title">
        {title}
      </h2>
      <p className="empty-panel__text">{text}</p>
      {children}
    </section>
  );
}

export function Banner({ age, text }: { age: string; text?: string }) {
  const title = `The factory machine hasn't reported for ${age}.`;
  return (
    <div className="overview__banner" role="status">
      <WifiOffIcon size={20} className="overview__banner-icon" />
      {text ? (
        <div>
          <p className="overview__banner-title">{title}</p>
          <p className="overview__banner-text">{text}</p>
        </div>
      ) : (
        <div>
          <p className="overview__banner-title">
            <span className="desktop-only">{title}</span>
            <span className="mobile-only">{`Factory machine silent for ${age}`}</span>
          </p>
          <p className="overview__banner-text">
            <span className="desktop-only">
              This is what it said last. Builds may have moved on since.
            </span>
            <span className="mobile-only">
              Showing its last report. Builds may have moved on since.
            </span>
          </p>
        </div>
      )}
    </div>
  );
}

export function ErrorPanel({
  title,
  retry,
}: {
  title: string;
  retry: () => void;
}) {
  return (
    <Panel
      icon={<TriangleAlertIcon size={28} />}
      className="overview__panel--error"
      title={title}
      text="marge's server didn't answer. Nothing has changed in the factory itself."
    >
      <button type="button" className="overview__retry" onClick={retry}>
        <RefreshIcon size={18} />
        Try again
      </button>
    </Panel>
  );
}
