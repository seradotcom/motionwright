import { describe, expect, it } from "vitest";

type NodeFs = {
  readdirSync(path: URL, options: { recursive: true }): string[];
  readFileSync(path: URL, encoding: "utf8"): string;
};

/**
 * Interface copy never joins words with a middle dot; it uses layout, commas,
 * parentheses or real sentences instead.
 * Generated project content (captions, disclosures, measured labels) is out of scope.
 */
const GENERATED_CONTENT = ["creativeProduction.ts", "measuredData.ts", "contextLabel.ts"];

const fsModule = "node:fs";
const fs = await import(/* @vite-ignore */ fsModule) as NodeFs;
const sourceRoot = new URL("../", import.meta.url);
const sources = fs.readdirSync(sourceRoot, { recursive: true })
  .map(path => path.replaceAll("\\", "/"))
  .filter(path => /\.(ts|tsx)$/.test(path) && !/\.test\.(ts|tsx)$/.test(path))
  .filter(path => !GENERATED_CONTENT.some(name => path.endsWith(name)));

describe("interface copy", () => {
  it("never separates words with a middle dot", () => {
    const offenders = sources.filter(path => fs.readFileSync(new URL(path, sourceRoot), "utf8").includes("·"));
    expect(offenders).toEqual([]);
  });
});
