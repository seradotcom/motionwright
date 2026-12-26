import { useState } from "react";
import type { TimelineEdit } from "../timelineEdits";
import type { Project } from "../types";
import { Button, Disclosure, Field, IconButton, ScrubSlider, Select, Switch, TextInput } from "../ui";
import { X } from "../studioIcons";
import { adjustmentOf, adjustedWith, controlValue, propertyName, sameTarget, versionAuthor, versionTitle,
  type FreeScene, type FreeSceneAdjustment, type FreeSceneControl, type FreeSceneTarget, type FreeSceneValue } from "./freeScene";
import { adjustEdit, valueEdit } from "./freeSceneEdits";
import { AmountField, FieldRow, hexColor, PaintField, WordsField } from "./fields";
import type { SceneItem, SceneProblem, SceneSubject } from "./scenePreview";
import { selectInScene, updateSceneSession, useSceneSession } from "./sceneSession";
import SceneCode from "./SceneCode";

const targetKey = (target: FreeSceneTarget) => JSON.stringify(target.kind === "element" ? [target.selector] : [target.scene, target.path]);
const problemText = (problem: SceneProblem) => ({
  missing_file: "A file is missing: ", missing_element: "Nothing matches ", blocked_request: "The scene asked for something outside the project: ",
  unusable_adjustment: "This style could not be used: ",
} as Record<string, string | undefined>)[problem.kind] ?? "";

/** Changes a scene drawn by its own code without opening the code. */
export default function FreeSceneInspector({ project, free, deliverableId, sceneSeconds, commitEdit }: {
  project: Project;
  free: FreeScene;
  deliverableId: string | null;
  sceneSeconds: number;
  commitEdit?: (edit: TimelineEdit) => Promise<void>;
}) {
  const session = useSceneSession();
  const open = session.sceneId === free.scene_id;
  const subject = open ? session.subject : null;
  const saved = free.adjustments ?? [];
  const palette = project.visual_language.palette.map(token => ({ name: token.name, value: token.value }));
  const save = async (edit: TimelineEdit) => {
    try { await commitEdit?.(edit); } catch { /* the app already says why it was not saved */ }
  };
  const controls = free.current.source.controls ?? [];
  const lost = open ? session.lost.filter(item => saved.some(own => own.property === item.property && sameTarget(own.target, item.target))) : [];
  const problems = open ? session.problems.filter(problem => problem.kind !== "lost_adjustment") : [];
  const others = [...new Map(saved.filter(item => !sameTarget(item.target, subject?.target)).map(item => [targetKey(item.target), item])).values()];

  return <div className="free-scene-inspector">
    <section className="inspector-section" aria-label="Picture">
      <SubjectPicker items={open ? session.layers : []} subject={subject} ready={open && session.ready} />
      {subject && <SubjectFields key={targetKey(subject.target)} subject={subject} saved={saved} draft={session.draft} palette={palette}
        sceneSeconds={sceneSeconds} disabled={!commitEdit}
        onPreview={draft => updateSceneSession({ draft })}
        onSave={async (label, set, clear) => {
          await save(adjustEdit(project, free.scene_id, label, set, clear));
          updateSceneSession({ draft: [] });
        }} />}
    </section>

    {(lost.length > 0 || problems.length > 0) && <section className="inspector-section scene-attention" aria-label="Needs attention">
      {lost.length > 0 && <>
        <p role="status">{lost.length === 1 ? "One change you made" : lost.length + " changes you made"} no longer match anything in this scene.
          They are kept in case the code brings it back.</p>
        <ul>{lost.map(item => <li key={targetKey(item.target) + item.property}>
          <span>{item.label}, {propertyName(item.property).toLowerCase()}</span>
          <Button size="compact" variant="ghost" disabled={!commitEdit} aria-label={"Remove the change to " + item.label}
            onClick={() => void save(adjustEdit(project, free.scene_id, "Remove a change", [], [{ target: item.target, property: item.property }]))}>Remove</Button>
        </li>)}</ul>
      </>}
      {problems.length > 0 && <Disclosure summary={problems.length === 1 ? "The scene reported a problem" : "The scene reported " + problems.length + " problems"}>
        <ul>{problems.slice(0, 20).map((problem, index) => <li key={index}><span>{problemText(problem)}{problem.detail}</span></li>)}</ul>
      </Disclosure>}
    </section>}

    {controls.length > 0 && <section className="inspector-section" aria-label="Scene controls">
      <h3 className="inspector-section-title">Controls</h3>
      {controls.map(control => <ControlField key={control.id} control={control} value={controlValue(free, control)} palette={palette}
        disabled={!commitEdit} changed={free.values?.[control.id] !== undefined}
        onSave={value => void save(valueEdit(project, free.scene_id, control, value))} />)}
    </section>}

    {others.length > 0 && <section className="inspector-section" aria-label="Also changed by hand">
      <h3 className="inspector-section-title">Also changed by hand</h3>
      <ul className="scene-changed">{others.map(item => <li key={targetKey(item.target)}>
        <Button size="compact" variant="ghost" disabled={!open} onClick={() => void selectInScene(item.target)}>{item.label}</Button>
        <IconButton icon={X} size="sm" label={"Undo every change to " + item.label} disabled={!commitEdit}
          onClick={() => void save(adjustEdit(project, free.scene_id, "Reset " + item.label, [], [{ target: item.target }]))} />
      </li>)}</ul>
    </section>}

    <section className="inspector-section" aria-label="Scene code">
      <h3 className="inspector-section-title">Code</h3>
      <p className="scene-version"><strong>{versionTitle(free.current)}</strong>
        <span>Version {free.current.number}, written by {versionAuthor(free.current) === "You" ? "you" : "the Agent"}</span></p>
      <SceneCode project={project} free={free} deliverableId={deliverableId} commitEdit={commitEdit} />
    </section>
  </div>;
}

function SubjectPicker({ items, subject, ready }: { items: readonly SceneItem[]; subject: SceneSubject | null; ready: boolean }) {
  const known = subject && !items.some(item => sameTarget(item.target, subject.target)) ? [subject, ...items] : items;
  return <>
    <Field label="Selected">
      <Select value={subject ? targetKey(subject.target) : ""} disabled={!ready} onChange={event => {
        const chosen = known.find(item => targetKey(item.target) === event.target.value);
        void selectInScene(chosen?.target ?? null);
      }}>
        <option value="">{ready ? "Click anything in the picture" : "The picture is not open"}</option>
        {known.map(item => <option key={targetKey(item.target)} value={targetKey(item.target)}>{item.label}</option>)}
      </Select>
    </Field>
    {subject && subject.ancestors.length > 0 && <div className="scene-parents" role="group" aria-label="Contained in">
      {subject.ancestors.map(item => <Button key={targetKey(item.target)} size="compact" variant="ghost"
        onClick={() => void selectInScene(item.target)}>{item.label}</Button>)}
    </div>}
  </>;
}

type Clear = { target: FreeSceneTarget; property?: string }[];
function SubjectFields({ subject, saved, draft, palette, sceneSeconds, disabled, onPreview, onSave }: {
  subject: SceneSubject; saved: readonly FreeSceneAdjustment[]; draft: readonly FreeSceneAdjustment[];
  palette: readonly { name: string; value: string }[]; sceneSeconds: number; disabled: boolean;
  onPreview: (draft: FreeSceneAdjustment[]) => void;
  onSave: (label: string, set: FreeSceneAdjustment[], clear?: Clear) => Promise<void>;
}) {
  const now = adjustedWith(saved, draft);
  const change = (property: string, value: FreeSceneValue): FreeSceneAdjustment => ({ target: subject.target, label: subject.label, property, value });
  const chosen = (property: string) => adjustmentOf(now, subject.target, property)?.value;
  const amount = (property: string, otherwise: number) => {
    const value = chosen(property);
    return typeof value === "number" ? value : otherwise;
  };
  const measured = (name: string, otherwise = 0) => {
    const value = subject.style[name];
    return typeof value === "number" ? value : otherwise;
  };
  const row = (property: string, field: React.ReactNode, also: string[] = []) => {
    const own = [property, ...also].filter(name => adjustmentOf(saved, subject.target, name));
    return <FieldRow key={property} name={propertyName(property)} adjusted={own.length > 0}
      onReset={disabled ? undefined : () => void onSave("Reset " + propertyName(property).toLowerCase(), [],
        own.map(name => ({ target: subject.target, property: name })))}>{field}</FieldRow>;
  };
  const number = (property: string, label: string, value: number, extra: { unit?: string; step?: number; min?: number; max?: number } = {}) =>
    <AmountField label={label} value={value} disabled={disabled} {...extra}
      onPreview={next => onPreview([change(property, next)])} onSave={next => void onSave(label + " of " + subject.label, [change(property, next)])} />;
  /** Shown as a percentage, kept as a fraction. */
  const percent = (property: string, label: string, extra: { min?: number; max?: number } = {}) =>
    <AmountField label={label} value={Math.round(amount(property, 1) * 1000) / 10} unit="%" min={0} disabled={disabled} {...extra}
      onPreview={next => onPreview([change(property, next / 100)])} onSave={next => void onSave(label + " of " + subject.label, [change(property, next / 100)])} />;
  const paint = (property: string, label: string, value: string) => <PaintField label={label} value={value} palette={palette} disabled={disabled}
    onPreview={next => onPreview([change(property, next)])} onSave={next => void onSave(label + " of " + subject.label, [change(property, next)])} />;
  const depth = subject.target.kind === "object3d", text = subject.text !== null;
  const color = hexColor(String(chosen("color") ?? subject.style.color ?? "")), background = hexColor(String(chosen("background") ?? subject.style.background ?? ""));
  const drawn = ["path", "rect", "circle", "ellipse", "line"].includes(subject.kind);
  const unit = depth ? undefined : "px", step = depth ? 0.05 : 1;
  const hidden = chosen("hidden") === true;

  return <div className="scene-fields">
    {text && row("text", <WordsField label="Text" value={String(chosen("text") ?? subject.text)} disabled={disabled}
      onPreview={next => onPreview([change("text", next)])} onSave={next => void onSave("Text of " + subject.label, [change("text", next)])} />)}
    {(text || drawn || depth) && color && row("color", paint("color", "Color", color))}
    {!depth && !drawn && !text && background && row("background", paint("background", "Background", background))}
    {text && <div className="scene-pair">
      {row("font_size", number("font_size", "Size", amount("font_size", measured("font_size", 16)), { unit: "px", min: 1 }))}
      {row("font_weight", number("font_weight", "Weight", amount("font_weight", measured("font_weight", 400)), { step: 50, min: 1, max: 1000 }))}
    </div>}
    <div className="scene-pair">
      {row("x", number("x", "Move across", amount("x", 0), { unit, step }))}
      {row("y", number("y", depth ? "Move up" : "Move down", amount("y", 0), { unit, step }))}
    </div>
    {depth && row("z", number("z", "Move closer", amount("z", 0), { step }))}
    <div className="scene-pair">
      {row("scale", percent("scale", "Scale"))}
      {depth ? row("rotation_z", number("rotation_z", "Rotation", amount("rotation_z", 0), { unit: "°" }))
        : row("rotation", number("rotation", "Rotation", amount("rotation", 0), { unit: "°" }))}
    </div>
    {depth ? <div className="scene-pair">
      {row("rotation_x", number("rotation_x", "Tilt", amount("rotation_x", 0), { unit: "°" }))}
      {row("rotation_y", number("rotation_y", "Turn", amount("rotation_y", 0), { unit: "°" }))}
    </div> : <div className="scene-pair">
      {row("opacity", percent("opacity", "Opacity", { max: 100 }))}
      {row("start", number("start", "Starts later", amount("start", 0), { unit: "s", step: 0.1, min: -sceneSeconds, max: sceneSeconds }))}
    </div>}
    <label className="scene-toggle"><span>Visible</span>
      <Switch checked={!hidden} disabled={disabled} onChange={event =>
        void onSave((event.target.checked ? "Show " : "Hide ") + subject.label, [change("hidden", !event.target.checked)])} /></label>
    {!depth && <MoreStyles subject={subject} saved={saved} chosen={chosen} disabled={disabled} text={text} number={number} measured={measured} amount={amount}
      row={row} onSave={(property, value) => void onSave(propertyName(property) + " of " + subject.label, [change(property, value)])} />}
  </div>;
}

/** Every other style there is, by its CSS name. */
function MoreStyles({ subject, saved, chosen, disabled, text, number, measured, amount, row, onSave }: {
  subject: SceneSubject; saved: readonly FreeSceneAdjustment[]; chosen: (property: string) => FreeSceneValue | undefined; disabled: boolean; text: boolean;
  number: (property: string, label: string, value: number, extra?: { unit?: string; step?: number; min?: number; max?: number }) => React.ReactNode;
  measured: (name: string, otherwise?: number) => number; amount: (property: string, otherwise: number) => number;
  row: (property: string, field: React.ReactNode) => React.ReactNode; onSave: (property: string, value: string) => void;
}) {
  const [name, setName] = useState(""), [value, setValue] = useState("");
  const styled = saved.filter(item => item.property.startsWith("css:") && sameTarget(item.target, subject.target));
  const property = name.trim().toLowerCase().replace(/\s+/g, "-");
  const usable = /^-{0,2}[a-z][a-z0-9-]*$/.test(property) && value.trim() !== "" && CSS.supports(property, value.trim());
  const written = property !== "" && value.trim() !== "";
  return <Disclosure summary="More styles">
    <div className="scene-fields">
      {text ? <div className="scene-pair">
        {row("letter_spacing", number("letter_spacing", "Letter spacing", amount("letter_spacing", measured("letter_spacing")), { unit: "px", step: 0.5 }))}
        {row("line_height", number("line_height", "Line height", amount("line_height", measured("line_height", 1.2)), { step: 0.05, min: 0 }))}
      </div> : <>
        <div className="scene-pair">
          {row("width", number("width", "Width", amount("width", measured("width")), { unit: "px", min: 0 }))}
          {row("height", number("height", "Height", amount("height", measured("height")), { unit: "px", min: 0 }))}
        </div>
        {row("radius", number("radius", "Corners", amount("radius", measured("radius")), { unit: "px", min: 0 }))}
      </>}
      {styled.map(item => row(item.property, <Field label={propertyName(item.property)}>
        <TextInput readOnly value={String(chosen(item.property) ?? item.value)} /></Field>))}
      <div className="scene-pair">
        <Field label="Any style"><TextInput value={name} placeholder="box-shadow" spellCheck={false} disabled={disabled}
          onChange={event => setName(event.target.value)} /></Field>
        <Field label="Value"><TextInput value={value} placeholder="0 20px 60px black" spellCheck={false} disabled={disabled}
          onChange={event => setValue(event.target.value)} /></Field>
      </div>
      {written && !usable && <p className="renderer-note" role="status">This is not a style a page can use.</p>}
      <Button size="compact" disabled={disabled || !usable} onClick={() => {
        onSave("css:" + property, value.trim());
        setName("");
        setValue("");
      }}>Add style</Button>
    </div>
  </Disclosure>;
}

function ControlField({ control, value, changed, palette, disabled, onSave }: {
  control: FreeSceneControl; value: FreeSceneValue; changed: boolean; palette: readonly { name: string; value: string }[];
  disabled: boolean; onSave: (value: FreeSceneValue | null) => void;
}) {
  const kind = control.value;
  const [sliding, setSliding] = useState<number | null>(null);
  let field: React.ReactNode;
  if (kind.kind === "text") field = <WordsField label={control.label} value={String(value)} disabled={disabled} onSave={onSave} />;
  else if (kind.kind === "color") {
    const color = hexColor(String(value));
    field = color ? <PaintField label={control.label} value={color} palette={palette} disabled={disabled} onSave={onSave} />
      : <WordsField label={control.label} value={String(value)} disabled={disabled} onSave={onSave} />;
  } else if (kind.kind === "toggle") field = <label className="scene-toggle"><span>{control.label}</span>
    <Switch checked={value === true} disabled={disabled} onChange={event => onSave(event.target.checked)} /></label>;
  else if (kind.kind === "choice") field = <Field label={control.label}>
    <Select value={String(value)} disabled={disabled} onChange={event => onSave(event.target.value)}>
      {kind.options.map(option => <option key={option}>{option}</option>)}
    </Select></Field>;
  else if (kind.min !== undefined && kind.max !== undefined) {
    const shown = sliding ?? Number(value), settle = () => { if (sliding !== null) { onSave(sliding); setSliding(null); } };
    field = <Field label={control.label}><ScrubSlider aria-label={control.label} min={kind.min} max={kind.max} step={kind.step ?? "any"} value={shown}
      reading={String(Math.round(shown * 1000) / 1000)} disabled={disabled} onChange={event => setSliding(Number(event.target.value))}
      onPointerUp={settle} onKeyUp={settle} onBlur={settle} /></Field>;
  } else field = <AmountField label={control.label} value={Number(value)} min={kind.min} max={kind.max} step={kind.step} disabled={disabled}
    onPreview={() => undefined} onSave={onSave} />;
  return <FieldRow name={control.label} adjusted={changed} onReset={disabled ? undefined : () => onSave(null)}>{field}</FieldRow>;
}
