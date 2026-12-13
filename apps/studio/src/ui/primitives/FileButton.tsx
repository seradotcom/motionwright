import { forwardRef, useState } from "react";
import type { ChangeEvent, InputHTMLAttributes } from "react";
import { FileUp } from "../../studioIcons";
import { classNames } from "./classNames";

export type FileButtonProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "children"> & {
  /** The action, shown on the button ("Import beat draft"). */
  children: string;
  /** Accessible name of the file input; defaults to the button text. */
  "aria-label"?: string;
};

/**
 * A file picker that reads as a Studio button. The real file input stays inside the label,
 * visually hidden, so keyboard, forms and test helpers keep using it as before.
 */
export const FileButton = forwardRef<HTMLInputElement, FileButtonProps>(function FileButton({
  children, className, onChange, disabled, "aria-label": ariaLabel, ...props
}, ref) {
  const [chosen, setChosen] = useState("");
  const change = (event: ChangeEvent<HTMLInputElement>) => {
    setChosen(event.target.files?.[0]?.name ?? "");
    onChange?.(event);
  };
  return (
    <label className={classNames("mw-file-button", className)} data-disabled={disabled || undefined}>
      <span className="mw-button" data-variant="secondary" data-size="compact" aria-hidden="true">
        <FileUp size={13} aria-hidden="true" />{children}
      </span>
      <input ref={ref} type="file" className="mw-file-button-input" aria-label={ariaLabel ?? children}
        disabled={disabled} onChange={change} {...props} />
      {chosen && <span className="mw-file-button-name" title={chosen}>{chosen}</span>}
    </label>
  );
});
