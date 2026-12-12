import { forwardRef } from "react";
import type { InputHTMLAttributes } from "react";
import { classNames } from "./classNames";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

/** An immediate on/off setting. */
export const Switch = forwardRef<HTMLInputElement, Props>(function Switch({ className, ...props }, ref) {
  return <input ref={ref} type="checkbox" role="switch" className={classNames("mw-switch", className)} {...props} />;
});

/** A choice inside a list that is applied later. */
export const Checkbox = forwardRef<HTMLInputElement, Props>(function Checkbox({ className, ...props }, ref) {
  return <input ref={ref} type="checkbox" className={classNames("mw-checkbox", className)} {...props} />;
});
