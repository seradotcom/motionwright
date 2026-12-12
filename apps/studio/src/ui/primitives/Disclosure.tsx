import type { DetailsHTMLAttributes, ReactNode } from "react";
import { ChevronRight } from "../../studioIcons";
import { classNames } from "./classNames";

/** The chevron that leads every disclosure summary; it turns when the section opens. */
export function DisclosureChevron() {
  return <ChevronRight size={14} aria-hidden="true" className="mw-disclosure-chevron" />;
}

/** A section that opens in place: a 32px summary row led by the chevron. */
export function Disclosure({ summary, children, className, ...props }: DetailsHTMLAttributes<HTMLDetailsElement> & {
  summary: ReactNode;
  children: ReactNode;
}) {
  return <details className={classNames("mw-disclosure", className)} {...props}>
    <summary><DisclosureChevron />{summary}</summary>
    {children}
  </details>;
}
