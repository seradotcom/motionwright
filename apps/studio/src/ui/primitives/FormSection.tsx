import { useId } from "react";
import type { ReactNode } from "react";
import { classNames } from "./classNames";

/**
 * A titled group of fields. The purpose line is required: it says where what
 * is typed ends up and who reads it.
 */
export function FormSection({ title, purpose, badge, className, children }: {
  title: ReactNode;
  purpose: ReactNode;
  /** A chip naming who reads this section, for example "On screen". */
  badge?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return <section className={classNames("mw-form-section", className)} aria-labelledby={id + "-title"} aria-describedby={id + "-purpose"}>
    <div className="mw-form-section-head">
      <h4 className="mw-form-section-title"><span id={id + "-title"}>{title}</span>{badge}</h4>
      <p className="mw-form-section-purpose" id={id + "-purpose"}>{purpose}</p>
    </div>
    {children}
  </section>;
}
