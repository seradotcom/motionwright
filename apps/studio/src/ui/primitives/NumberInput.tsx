import { forwardRef } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { useFieldControl } from "./Field";
import { classNames } from "./classNames";

export type NumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  /** Unit shown after the value, such as "s" or "px". */
  unit?: ReactNode;
};

export const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(function NumberInput({ unit, className, ...rest }, ref) {
  const { props, locked } = useFieldControl(rest);
  const input = <input ref={ref} type="number" inputMode="decimal" className={classNames("mw-number-input", className)}
    {...props} readOnly={props.readOnly || locked || undefined} />;
  if (unit === undefined) return input;
  return <span className="mw-number-field">{input}<span className="mw-field-unit" aria-hidden="true">{unit}</span></span>;
});
