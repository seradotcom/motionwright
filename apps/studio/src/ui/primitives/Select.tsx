import { forwardRef } from "react";
import type { SelectHTMLAttributes } from "react";
import { useFieldControl } from "./Field";
import { classNames } from "./classNames";

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement>;

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ className, ...rest }, ref) {
  const { props, locked } = useFieldControl(rest);
  return <select ref={ref} className={classNames("mw-select", className)} {...props} disabled={props.disabled || locked || undefined} />;
});
