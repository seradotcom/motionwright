import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Film } from "../../studioIcons";
import { Chip } from "./Chip";
import { Disclosure, DisclosureChevron } from "./Disclosure";
import { MenuChoice, MenuRow } from "./MenuRow";
import { SegmentedChoice, SegmentedControl } from "./SegmentedControl";
import { Checkbox, Switch } from "./Switch";

const noop = () => undefined;

describe("MenuRow", () => {
  it("is a button row with a single size when it has no description", () => {
    const html = renderToStaticMarkup(<MenuRow icon={Film} label="Left" />);
    expect(html).toMatch(/^<button type="button" class="mw-menu-row" data-size="single"/);
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(html).not.toContain("mw-menu-row-check");
  });

  it("grows to the tall size with a description and shows the check when selected", () => {
    const html = renderToStaticMarkup(<MenuRow label="Export" description="Save a file" selected aria-pressed />);
    expect(html).toContain('data-size="tall"');
    expect(html).toMatch(/<small id="([^"]+)-description">Save a file<\/small>/);
    const id = /<small id="([^"]+)-description">/.exec(html)![1];
    expect(html).toContain('aria-labelledby="' + id + '-label" aria-describedby="' + id + '-description"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("mw-menu-row-check");
  });

  it("keeps a legacy class for existing selectors", () => {
    expect(renderToStaticMarkup(<MenuRow label="Go" className="agent-action" />)).toContain('class="mw-menu-row agent-action"');
  });

  it("lays a radio choice out as a row with the radio as the control", () => {
    const html = renderToStaticMarkup(<MenuChoice name="scope" value="scene" label="Scene" checked onChange={noop} disabled />);
    expect(html).toMatch(/^<label class="mw-menu-row" data-choice="radio" data-size="single" data-disabled="true">/);
    expect(html).toMatch(/<input type="radio" class="mw-radio"[^>]*disabled=""/);
  });

  it("hides the radio and marks the chosen row with a check in the menu form", () => {
    const html = renderToStaticMarkup(<MenuChoice indicator="check" name="runner" value="a" label="Request file" checked onChange={noop} />);
    expect(html).toContain('data-choice="check"');
    expect(html).toMatch(/<input type="radio" class="sr-only"/);
    expect(html).toMatch(/<svg[^>]*class="[^"]*mw-menu-row-check/);
  });
});

describe("SegmentedControl", () => {
  const items = [{ value: "a", label: "Design", name: "Show design" }, { value: "b", label: "Frames", disabled: true }] as const;

  it("is a named group of pressed buttons", () => {
    const html = renderToStaticMarkup(<SegmentedControl label="Preview source" items={items} value="a" onChange={noop} />);
    expect(html).toMatch(/^<div role="group" aria-label="Preview source" class="mw-segmented" data-size="28">/);
    expect(html).toContain('aria-pressed="true" aria-label="Show design"');
    expect(html).toMatch(/aria-pressed="false"[^>]*disabled=""/);
  });

  it("offers a radio form for fieldsets", () => {
    const html = renderToStaticMarkup(<SegmentedChoice name="placement" items={items} value="b" onChange={noop} />);
    expect(html).toContain('class="mw-segmented" data-size="32" data-choice=""');
    expect(html).toMatch(/<input type="radio" class="sr-only"[^>]*name="placement"[^>]*checked=""[^>]*value="b"/);
    expect(html).toContain('data-disabled="true"');
  });
});

describe("Switch and Checkbox", () => {
  it("gives the switch its role so it reads as on and off", () => {
    expect(renderToStaticMarkup(<Switch checked onChange={noop} />)).toMatch(/type="checkbox" role="switch" class="mw-switch"/);
  });

  it("keeps the checkbox a plain checkbox", () => {
    const html = renderToStaticMarkup(<Checkbox />);
    expect(html).toContain('type="checkbox" class="mw-checkbox"');
    expect(html).not.toContain("role=");
  });
});

describe("Chip", () => {
  it("is a data chip by default with no remove button", () => {
    const html = renderToStaticMarkup(<Chip>main</Chip>);
    expect(html).toContain('class="mw-chip" data-size="data"');
    expect(html).not.toContain("button");
  });

  it("names its remove button", () => {
    const html = renderToStaticMarkup(<Chip size="control" icon={Film} removeLabel="Remove reference Intro" onRemove={noop}>Intro</Chip>);
    expect(html).toContain('data-size="control"');
    expect(html).toContain('aria-label="Remove reference Intro"');
    expect(html).toMatch(/<svg[^>]*width="14"/);
  });
});

describe("Disclosure", () => {
  it("leads the summary with the shared chevron", () => {
    const html = renderToStaticMarkup(<Disclosure summary="Details">Body</Disclosure>);
    expect(html).toMatch(/^<details class="mw-disclosure"><summary><svg[^>]*class="[^"]*mw-disclosure-chevron/);
    expect(renderToStaticMarkup(<DisclosureChevron />)).toMatch(/aria-hidden="true"/);
  });
});
