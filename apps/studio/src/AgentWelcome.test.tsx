import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import AgentWelcome, { AgentSuggestions, agentFollowUps, agentStarterPrompts } from "./AgentWelcome";

describe("AgentWelcome", () => {
  it("names the scope the Agent will edit and the revision it starts from", () => {
    const html = renderToStaticMarkup(<AgentWelcome sceneName="Reasoning is solved" scopeLabel="All scene objects" revision={12} onPick={() => {}} />);
    expect(html).toContain("Reasoning is solved");
    expect(html).toContain("All scene objects");
    expect(html).toContain("r12");
  });

  it("offers starter prompts as shared buttons that only fill the composer", () => {
    const html = renderToStaticMarkup(<AgentWelcome sceneName="Intro" scopeLabel="Title" revision={1} onPick={() => {}} />);
    const prompts = agentStarterPrompts("Title");
    expect(prompts.length).toBeGreaterThanOrEqual(3);
    for (const prompt of prompts) expect(html).toContain(prompt);
    expect(html.match(/class="mw-button agent-suggestion"/g)?.length).toBe(prompts.length);
    expect(html).toContain('aria-label="Starter prompts"');
  });

  it("disables starter prompts while the composer cannot accept text", () => {
    const html = renderToStaticMarkup(<AgentWelcome sceneName="Intro" scopeLabel="Title" revision={1} disabled onPick={() => {}} />);
    expect(html.match(/disabled=""/g)?.length).toBe(agentStarterPrompts("Title").length);
  });

  it("phrases object prompts for a single object and scene prompts for the whole scene", () => {
    expect(agentStarterPrompts("All scene objects").join(" ")).toMatch(/scene/i);
    expect(agentStarterPrompts("Headline").join(" ")).toContain("Headline");
  });
});

describe("AgentSuggestions", () => {
  it("phrases follow-ups for the current scope and renders each as one shared button", () => {
    const prompts = agentFollowUps("Headline");
    expect(prompts.join(" ")).toContain("Headline");
    const html = renderToStaticMarkup(<AgentSuggestions label="Follow-ups" prompts={prompts} onPick={() => {}} />);
    expect(html).toContain('aria-label="Follow-ups"');
    expect(html.match(/class="mw-button agent-suggestion"/g)?.length).toBe(prompts.length);
  });
});
