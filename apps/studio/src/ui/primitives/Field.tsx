import { createContext, useContext, useId } from "react";
import type { ReactNode } from "react";

export type FieldState = "draft" | "mixed" | "locked";

export type FieldProps = {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  state?: FieldState;
  /** Characters used against the limit, shown beside the label. */
  counter?: { value: number; max: number };
  /** Use an existing control id so labels and specs that rely on it keep working. */
  id?: string;
  className?: string;
  children: ReactNode;
};

type FieldControl = { id: string; describedBy?: string; invalid: boolean; locked: boolean };

const FieldContext = createContext<FieldControl | null>(null);

const STATE_TEXT: Record<FieldState, string> = { draft: "Draft", mixed: "Mixed", locked: "Locked" };

export function Field({ label, hint, error, state, counter, id, className, children }: FieldProps) {
  const generated = useId();
  const controlId = id ?? generated + "control";
  const hintId = hint ? generated + "hint" : undefined;
  const errorId = error ? generated + "error" : undefined;
  const stateId = state ? generated + "state" : undefined;
  const describedBy = [stateId, hintId, errorId].filter(Boolean).join(" ") || undefined;
  const over = !!counter && counter.value > counter.max;
  return (
    <div className={className ? "mw-field " + className : "mw-field"} data-state={state} data-invalid={error || over ? true : undefined}>
      <div className="mw-field-heading">
        <label className="mw-field-label" htmlFor={controlId}>{label}</label>
        {state && <span className="mw-field-state" id={stateId}>{STATE_TEXT[state]}</span>}
        {counter && <span className="mw-field-counter" aria-hidden="true"
          data-level={counter.value > counter.max ? "over" : counter.value >= counter.max * 0.9 ? "near" : undefined}>
          {counter.value}/{counter.max}</span>}
      </div>
      <FieldContext.Provider value={{ id: controlId, describedBy, invalid: Boolean(error) || over, locked: state === "locked" }}>
        {children}
      </FieldContext.Provider>
      {hint && <p className="mw-field-hint" id={hintId}>{hint}</p>}
      {error && <p className="mw-field-error" id={errorId} role="alert">{error}</p>}
    </div>
  );
}

/** Props a control inside a Field takes from it; explicit props still win. */
export function useFieldControl<T extends { id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean | "true" | "false" | "grammar" | "spelling" }>(props: T) {
  const field = useContext(FieldContext);
  if (!field) return { props, locked: false };
  return {
    locked: field.locked,
    props: {
      ...props,
      id: props.id ?? field.id,
      "aria-describedby": props["aria-describedby"] ?? field.describedBy,
      "aria-invalid": props["aria-invalid"] ?? (field.invalid || undefined),
    },
  };
}
