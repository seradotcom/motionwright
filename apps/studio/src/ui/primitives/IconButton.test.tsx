import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Plus } from "../../studioIcons";
import { IconButton } from "./IconButton";

describe("IconButton", () => {
  it("names the control with its label and hides the glyph", () => {
    const html = renderToStaticMarkup(<IconButton icon={Plus} label="Add scene" />);
    expect(html).toContain('class="mw-icon-button"');
    expect(html).toContain('aria-label="Add scene"');
    expect(html).toContain('data-studio-tooltip="Add scene"');
    expect(html).toContain('type="button"');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it("exposes shape, size and pressed state", () => {
    const html = renderToStaticMarkup(<IconButton icon={Plus} label="Pin" shape="round" size="sm" pressed />);
    expect(html).toContain('data-shape="round"');
    expect(html).toContain('data-size="sm"');
    expect(html).toContain('aria-pressed="true"');
  });

  it("defaults to a square medium control without a pressed state", () => {
    const html = renderToStaticMarkup(<IconButton icon={Plus} label="Add" />);
    expect(html).toContain('data-shape="square"');
    expect(html).toContain('data-size="md"');
    expect(html).not.toContain("aria-pressed");
  });

  it("keeps legacy class names for existing selectors", () => {
    expect(renderToStaticMarkup(<IconButton icon={Plus} label="Add" className="plain-icon" />))
      .toContain('class="mw-icon-button plain-icon"');
  });

  it("keeps an explicit glyph size", () => {
    expect(renderToStaticMarkup(<IconButton icon={Plus} label="Add" iconSize={13} />)).toMatch(/<svg[^>]*width="13"/);
  });

  it("renders a prepared glyph element unchanged for animated icons", () => {
    const glyph = <span className="panel-disclosure-hit" aria-hidden="true"><Plus size={16} /></span>;
    const html = renderToStaticMarkup(<IconButton icon={glyph} label="Collapse project rail" />);
    expect(html).toContain('aria-label="Collapse project rail"');
    expect(html).toMatch(/<button[^>]*><span class="panel-disclosure-hit" aria-hidden="true"><svg[^>]*width="16"/);
  });

  it("requires a label", () => {
    // @ts-expect-error an icon-only control without a label has no accessible name
    const element = <IconButton icon={Plus} />;
    expect(element).toBeTruthy();
  });
});
