import { forwardRef } from "react";
import type { InputHTMLAttributes } from "react";
import { useFieldControl } from "./Field";
import { classNames } from "./classNames";

export type TextInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  type?: "text" | "search" | "email" | "url" | "tel" | "password";
};

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput({ type = "text", className, ...rest }, ref) {
  const { props, locked } = useFieldControl(rest);
  return <input ref={ref} type={type} className={classNames("mw-text-input", className)} {...props} readOnly={props.readOnly || locked || undefined} />;
});
