import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Plus } from "../../studioIcons";
import { Icon } from "./Icon";

describe("Icon", () => {
  it("wraps the glyph in a fixed, centered box sized by token", () => {
    const html = renderToStaticMarkup(<Icon icon={Plus} size="md" />);
    expect(html).toMatch(/^<span class="mw-icon" data-size="md" style="--mw-icon-box:var\(--icon-size-md\)" aria-hidden="true">/);
    expect(html).toContain('data-tabler-icon="plus"');
  });

  it("sizes small and large boxes from their own tokens", () => {
    expect(renderToStaticMarkup(<Icon icon={Plus} size="sm" />)).toContain("var(--icon-size-sm)");
    expect(renderToStaticMarkup(<Icon icon={Plus} size="lg" />)).toContain("var(--icon-size-lg)");
  });
});
