import { CircleHelp } from "../../studioIcons";
import { classNames } from "./classNames";

export type HintProps = {
  /** What the hint is about, read as "About <subject>". */
  subject: string;
  /** One or two plain sentences, shown on hover and keyboard focus. */
  children: string;
  className?: string;
};

/** A small help mark for things that are not controls themselves (section titles, status words). */
export function Hint({ subject, children, className }: HintProps) {
  return (
    <button type="button" className={classNames("mw-hint", className)} aria-label={"About " + subject}
      data-studio-tooltip={children}>
      <CircleHelp size={14} aria-hidden="true" />
    </button>
  );
}
