import { useEffect, useState } from "react";
import { listProjectLibrary, type ProjectLibrarySummary } from "./projectLibrary";

type Props = {
  currentProject: string;
  busy: boolean;
  onOpenProject: (id: string) => Promise<void>;
};

type RecentProjects = { kind: "loading" } | { kind: "error" } | { kind: "ready"; items: ProjectLibrarySummary[] };

export default function AgentRecentProjects({ currentProject, busy, onOpenProject }: Props) {
  const [attempt, setAttempt] = useState(0);
  const [projects, setProjects] = useState<RecentProjects>({ kind: "loading" });
  const [opening, setOpening] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    void listProjectLibrary({ cursor: null, limit: 5 }).then(
      page => { if (active) setProjects({ kind: "ready", items: page.items }); },
      () => { if (active) setProjects({ kind: "error" }); },
    );
    return () => { active = false; };
  }, [attempt]);

  const open = async (project: ProjectLibrarySummary) => {
    if (busy || opening || project.id === currentProject) return;
    setOpening(project.id);
    setError(undefined);
    try {
      await onOpenProject(project.id);
    } catch {
      setError("Could not open " + project.title + ". Try again or open it from the project library.");
    } finally {
      setOpening(undefined);
    }
  };

  return <section className="assistant-recent-projects" aria-label="Recent projects" aria-busy={projects.kind === "loading" || Boolean(opening)}>
    <h3>Recent projects</h3>
    {projects.kind === "loading" && <p role="status">Reading projects…</p>}
    {projects.kind === "error" && <>
      <p role="alert">Recent projects could not be loaded.</p>
      <button type="button" className="button compact" onClick={() => {
        setProjects({ kind: "loading" });
        setAttempt(value => value + 1);
      }}>Retry</button>
    </>}
    {projects.kind === "ready" && (projects.items.length === 0 ? <p>No saved projects</p> :
      <ul>{projects.items.map(project => <li key={project.id}>
        <button type="button" className="button compact assistant-recent-project"
          aria-current={project.id === currentProject || undefined}
          aria-disabled={project.id === currentProject || Boolean(opening) || busy || undefined}
          onClick={() => void open(project)}>
          <bdi>{project.title}</bdi>
          {opening === project.id ? <span role="status">Opening…</span>
            : project.id === currentProject ? <span>Current</span> : null}
        </button>
      </li>)}</ul>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}
