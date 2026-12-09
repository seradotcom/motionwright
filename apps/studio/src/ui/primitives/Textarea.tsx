import { forwardRef } from "react";
import type { TextareaHTMLAttributes } from "react";
import { useFieldControl } from "./Field";
import { classNames } from "./classNames";

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement>;

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ className, ...rest }, ref) {
  const { props, locked } = useFieldControl(rest);
  return <textarea ref={ref} className={classNames("mw-textarea", className)} {...props} readOnly={props.readOnly || locked || undefined} />;
});
