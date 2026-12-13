import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ColorField } from "./ColorField";
import { Field } from "./Field";
import { FormSection } from "./FormSection";
import { ScrubSlider } from "./ScrubSlider";
import { TextInput } from "./TextInput";

const noop = () => undefined;

describe("Field counter", () => {
  it("shows the count beside the label and warns near the limit", () => {
    const html = renderToStaticMarkup(<Field label="Headline" counter={{ value: 60, max: 64 }}><TextInput /></Field>);
    expect(html).toContain('data-level="near"');
    expect(html).toContain("60/64");
    expect(html).not.toContain("aria-invalid");
  });

  it("marks the control invalid once the text is over the limit", () => {
    const html = renderToStaticMarkup(<Field label="Headline" counter={{ value: 80, max: 64 }}><TextInput /></Field>);
    expect(html).toContain('data-level="over"');
    expect(html).toContain('data-invalid="true"');
    expect(html).toMatch(/<input[^>]*aria-invalid="true"/);
  });
});

describe("FormSection", () => {
  it("names the section by its title and describes it by its purpose", () => {
    const html = renderToStaticMarkup(<FormSection title="Colour" purpose="Only this component.">x</FormSection>);
    const title = /<span id="([^"]+)">Colour<\/span>/.exec(html)?.[1];
    const purpose = /<p class="mw-form-section-purpose" id="([^"]+)">Only this component.<\/p>/.exec(html)?.[1];
    expect(title).toBeTruthy();
    expect(html).toContain('aria-labelledby="' + title + '" aria-describedby="' + purpose + '"');
  });
});

describe("ColorField", () => {
  it("keeps the swatch name, offers the hex value and the project palette", () => {
    const html = renderToStaticMarkup(<ColorField label="Accent" name="Hero accent" value="#a5c8df" onChange={noop}
      palette={[{ name: "ink", value: "#A5C8DF" }, { name: "named", value: "teal" }]} />);
    expect(html).toMatch(/<input type="color"[^>]*aria-label="Hero accent"/);
    expect(html).toContain('aria-label="Accent hex value"');
    expect(html).toContain('aria-label="Use ink for Accent" data-studio-tooltip="ink" aria-pressed="true"');
    expect(html).not.toContain("Use named");
  });
});

describe("ScrubSlider", () => {
  it("fills the travelled part and shows its reading", () => {
    const html = renderToStaticMarkup(<ScrubSlider aria-label="Component playhead" min={0} max={4} value={1} reading="1.00 s" onChange={noop} />);
    expect(html).toContain("--mw-range-fill:25%");
    expect(html).toContain('aria-label="Component playhead"');
    expect(html).toContain("1.00 s");
  });
});

describe("Hint and FileButton", () => {
  it("names a hint after its subject and carries the explanation as its tooltip", async () => {
    const { Hint } = await import("./Hint");
    const html = renderToStaticMarkup(<Hint subject="review state">Where this scene stands in review.</Hint>);
    expect(html).toContain('aria-label="About review state"');
    expect(html).toContain('data-studio-tooltip="Where this scene stands in review."');
  });
  it("keeps the real file input inside the label with the action as its name", async () => {
    const { FileButton } = await import("./FileButton");
    const html = renderToStaticMarkup(<FileButton accept=".json">Import beat draft</FileButton>);
    expect(html).toContain('type="file"');
    expect(html).toContain('aria-label="Import beat draft"');
    expect(html).toContain('accept=".json"');
    expect(html).not.toContain("Choose File");
  });
});
