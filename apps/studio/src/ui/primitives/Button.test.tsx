import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Plus } from "../../studioIcons";
import { Button } from "./Button";

describe("Button", () => {
  it("renders a typed shared button with its variant and size", () => {
    const html = renderToStaticMarkup(<Button variant="primary">Save order</Button>);
    expect(html).toContain('type="button"');
    expect(html).toContain('class="mw-button"');
    expect(html).toContain('data-variant="primary"');
    expect(html).toContain('data-size="md"');
    expect(html).toContain(">Save order<");
  });

  it("defaults to a secondary medium button", () => {
    const html = renderToStaticMarkup(<Button>Discard</Button>);
    expect(html).toContain('data-variant="secondary"');
    expect(html).toContain('data-size="md"');
  });

  it("is disabled and busy while pending", () => {
    const html = renderToStaticMarkup(<Button pending>Saving</Button>);
    expect(html).toMatch(/disabled=""/);
    expect(html).toContain('aria-busy="true"');
  });

  it("keeps legacy class names and native attributes for existing selectors", () => {
    const html = renderToStaticMarkup(<Button className="button compact" size="compact" data-scene-order-next aria-label="Next">Go</Button>);
    expect(html).toContain('class="mw-button button compact"');
    expect(html).toContain('data-size="compact"');
    expect(html).toContain('data-scene-order-next="true"');
    expect(html).toContain('aria-label="Next"');
  });

  it("places a decorative icon at the requested edge", () => {
    const start = renderToStaticMarkup(<Button icon={Plus}>Add</Button>);
    expect(start.indexOf("<svg")).toBeLessThan(start.indexOf("Add"));
    expect(start).toContain('aria-hidden="true"');
    const end = renderToStaticMarkup(<Button icon={Plus} iconPosition="end">Add</Button>);
    expect(end.indexOf("<svg")).toBeGreaterThan(end.indexOf("Add"));
  });

  it("marks full-width buttons", () => {
    expect(renderToStaticMarkup(<Button fullWidth>Wide</Button>)).toContain("data-full-width");
  });
});
