import { useState } from "react";
import { useCopy } from "../../hooks/useCopy";
import { CheckIcon, CopyIcon } from "../Icons/Icons";

export default function FixPromptPanel({
  base,
  count,
  prompt,
  showRerunNote,
}: {
  base: string;
  count: number;
  prompt: string;
  showRerunNote: boolean;
}) {
  const { copy, status, label } = useCopy();
  const [whole, setWhole] = useState(false);
  const items = count === 1 ? "1 missing item" : `${count} missing items`;

  return (
    <section className="side-panel" aria-labelledby="fix-prompt">
      <h2 id="fix-prompt" className="side-panel__title">
        Fix prompt
      </h2>
      <p className="side-panel__text">
        {`Paste it into an agent session in this repo. It opens one pull request against ${base} that adds the ${items}.`}
      </p>
      <pre
        className={`fix-prompt__block${whole ? "" : " fix-prompt__block--preview"}`}
        tabIndex={0}
        aria-label="The fix prompt"
      >
        {prompt}
      </pre>
      {whole ? null : (
        <button
          type="button"
          className="fix-prompt__more"
          onClick={() => setWhole(true)}
        >
          Show the whole prompt
        </button>
      )}
      <button
        type="button"
        className={`fix-prompt__copy fix-prompt__copy--${status}`}
        onClick={() => copy(prompt)}
      >
        {status === "copied" ? <CheckIcon size={18} /> : <CopyIcon size={18} />}
        <span aria-live="polite">{label}</span>
      </button>
      {showRerunNote ? (
        <p className="fix-prompt__note">
          {`Checks rerun within 15 min of the pull request merging into ${base}.`}
        </p>
      ) : null}
    </section>
  );
}
