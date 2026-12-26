export function ExternalLink({ href, label }: { href: string; label: string }) {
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
