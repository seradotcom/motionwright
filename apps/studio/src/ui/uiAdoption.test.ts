import { describe, expect, it } from "vitest";
import baseline from "./ui-adoption-baseline.json";
import { countAdoption, type AdoptionCounts } from "./uiAdoption";

type NodeFs = {
  readdirSync(path: URL, options: { recursive: true }): string[];
  readFileSync(path: URL, encoding: "utf8"): string;
};

// Vitest serves CSS modules as empty strings, so the guard reads the files directly.
const fsModule = "node:fs";
const fs = await import(/* @vite-ignore */ fsModule) as NodeFs;
const sourceRoot = new URL("../", import.meta.url);
const sources = fs.readdirSync(sourceRoot, { recursive: true })
  .map(path => path.replaceAll("\\", "/"))
  .filter(path => /\.(tsx|css)$/.test(path) && !/\.test\.tsx$/.test(path))
  .map(path => ({ path: "src/" + path, text: fs.readFileSync(new URL(path, sourceRoot), "utf8") }));

describe("shared UI adoption ratchet", () => {
  const counts = countAdoption(sources);

  it.each(Object.keys(baseline.limits) as Array<keyof AdoptionCounts>)("%s does not grow past the recorded baseline", metric => {
    expect(counts[metric], metric + " grew; use src/ui primitives and tokens instead").toBeLessThanOrEqual(baseline.limits[metric]);
  });

  it("reads the whole Studio source tree", () => {
    expect(sources.some(({ path }) => path === "src/App.tsx")).toBe(true);
    expect(sources.find(({ path }) => path === "src/styles.css")?.text).toContain(".button");
  });
});

describe("countAdoption", () => {
  it("counts raw buttons, hex colors and literal font sizes outside the shared UI layers", () => {
    expect(countAdoption([
      { path: "src/Feature.tsx", text: "<button type=\"button\">A</button><button>B</button>" },
      { path: "src/ui/primitives/Button.tsx", text: "<button type=\"button\" />" },
      { path: "src/feature.css", text: ".a { color: #fff; font-size: 12px; } .b { font-size: var(--font-size-2); background: #11223344; }" },
      { path: "src/ui/tokens/primitive.css", text: ":root { --mw-x: #000000; }" },
    ])).toEqual({ rawButtons: 2, hexColorsOutsideTokens: 2, literalFontSizes: 1 });
  });
});
