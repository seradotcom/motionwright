import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Field } from "./Field";
import { NumberInput } from "./NumberInput";
import { Select } from "./Select";
import { TextInput } from "./TextInput";
import { Textarea } from "./Textarea";

describe("Field", () => {
  it("labels its control and links the hint", () => {
    const html = renderToStaticMarkup(<Field label="Scene name" hint="Shown in the rail"><TextInput defaultValue="Intro" /></Field>);
    const id = /<input[^>]*id="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain('<label class="mw-field-label" for="' + id + '">Scene name</label>');
    const hint = /<p class="mw-field-hint" id="([^"]+)"/.exec(html)?.[1];
    expect(html).toMatch(new RegExp('<input[^>]*aria-describedby="' + hint + '"'));
  });

  it("marks the control invalid and announces the error", () => {
    const html = renderToStaticMarkup(<Field label="Duration" error="Use a positive number"><NumberInput unit="s" /></Field>);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Use a positive number");
    expect(html).toContain('type="number"');
    expect(html).toContain('class="mw-field-unit"');
  });

  it("states mixed, draft and locked values in text", () => {
    expect(renderToStaticMarkup(<Field label="Opacity" state="mixed"><TextInput /></Field>)).toContain(">Mixed<");
    expect(renderToStaticMarkup(<Field label="Opacity" state="draft"><TextInput /></Field>)).toContain(">Draft<");
    const locked = renderToStaticMarkup(<Field label="Opacity" state="locked"><TextInput /></Field>);
    expect(locked).toContain(">Locked<");
    expect(locked).toMatch(/<input[^>]*readOnly=""|<input[^>]*readonly=""/);
  });

  it("wires selects and text areas the same way", () => {
    const select = renderToStaticMarkup(<Field label="Renderer"><Select><option>Motion Canvas</option></Select></Field>);
    expect(select).toMatch(/<select[^>]*class="mw-select"[^>]*id="/);
    const area = renderToStaticMarkup(<Field label="Objective"><Textarea /></Field>);
    expect(area).toMatch(/<textarea[^>]*class="mw-textarea"[^>]*id="/);
  });
});
