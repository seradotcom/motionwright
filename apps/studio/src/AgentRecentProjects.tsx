import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown } from "./studioIcons";
import AgentConversationPin from "./AgentConversationPin";
import AgentRequestText from "./AgentRequestText";
import { readProjectAgentConversations, readRecentAgentConversations, setAgentConversationPinned,
  type AgentConversationLink, type RecentAgentConversation, type SavedAgentConversation } from "./agentConversations";
import type { Project } from "./types";
import { listProjectLibrary, type ProjectLibrarySummary } from "./projectLibrary";

type Props = {
  currentProject: Pick<Project, "id" | "generation" | "title">;
  busy: boolean;
  onOpenProject: (id: string) => Promise<void>;
  onOpenConversation?: (link: AgentConversationLink) => Promise<void>;
};

type RecentProjects = { kind: "loading" } | { kind: "error" } | { kind: "ready"; items: ProjectLibrarySummary[] };

function RecentConversations({ project, disabled, onResume }: {
  project: ProjectLibrarySummary;
  disabled: boolean;
  onResume: (link: AgentConversationLink) => Promise<void>;
}) {
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState<SavedAgentConversation[]>();
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<SavedAgentConversation>();
  const [resumeError, setResumeError] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const selection = useRef<HTMLButtonElement | null>(null);
  const title = useId();
  useEffect(() => {
    let live = true;
    void readProjectAgentConversations(project).then(rows => {
      if (live) setItems(rows);
    }, () => {
      if (live) setFailed(true);
    });
    return () => { live = false; };
  }, [project.id, project.generation, attempt]);
  useLayoutEffect(() => {
    if (selected) heading.current?.focus();
  }, [selected]);
  if (selected) return <section className="assistant-saved-conversation" aria-labelledby={title}>
    <h4 id={title} ref={heading} tabIndex={-1}><bdi>{selected.title}</bdi></h4>
    <div className="assistant-saved-conversation-actions">
      <button type="button" className="icon-button" aria-label="Back to conversations" data-studio-tooltip="Back to conversations"
        onClick={() => {
          setSelected(undefined);
          setResumeError(false);
          requestAnimationFrame(() => selection.current?.focus());
        }}><ArrowLeft size={16} aria-hidden="true" /></button>
      <button type="button" className="button compact" disabled={disabled}
        onClick={() => {
          setResumeError(false);
          void onResume(selected.link).catch(() => setResumeError(true));
        }}>Open project and resume</button>
    </div>
    {resumeError && <p role="alert">Open the same project generation and branch to resume this conversation.</p>}
    {selected.requests.length > 0 && <ol className="assistant-saved-messages" aria-label="Saved requests">
      {selected.requests.map((request, index) => <li key={index}>
        <AgentRequestText text={request.text} />
        <small className="assistant-saved-source"><span>{request.scene}</span><span>{request.scope}</span><span>r{request.revision}</span></small>
        <small className="assistant-request-state">Prepared locally</small>
      </li>)}
    </ol>}
    {selected.proposals.length > 0 && <ul aria-label="Saved proposals">{selected.proposals.map((label, index) =>
      <li key={index}><p dir="auto">{label}</p></li>)}</ul>}
    {selected.draft && <div><small>Draft</small><AgentRequestText text={selected.draft} readMoreLabel="Read full draft" /></div>}
  </section>;
  if (failed) return <div className="assistant-saved-conversation">
    <p role="alert">Saved conversations could not be read.</p>
    <button type="button" className="button compact" onClick={() => {
      setFailed(false);
      setAttempt(value => value + 1);
    }}>Retry conversations</button>
  </div>;
  if (!items) return <p role="status">Reading conversations…</p>;
  if (!items.length) return <p>No saved conversations</p>;
  return <ul className="assistant-saved-index" aria-label={"Conversations in " + project.title}>
    {items.map(item => <li className="assistant-conversation-row" key={item.link.id}>
      <button type="button" className="button compact assistant-conversation-open"
        ref={element => { if (element && selection.current?.dataset.conversation === item.link.id) selection.current = element; }}
        data-conversation={item.link.id} onClick={event => { selection.current = event.currentTarget; setSelected(item); }}>
        <bdi>{item.title}</bdi>
      </button>
      <AgentConversationPin title={item.title} pinned={item.pinned} onPin={async pinned => {
        if (!await setAgentConversationPinned(item.link, pinned)) return false;
        setItems(rows => rows?.map(row => row.link.id === item.link.id ? { ...row, pinned } : row)
          .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.savedAt - a.savedAt || a.link.id.localeCompare(b.link.id)));
        return true;
      }} />
    </li>)}
  </ul>;
}

export default function AgentRecentProjects({ currentProject, busy, onOpenProject, onOpenConversation }: Props) {
  const [attempt, setAttempt] = useState(0);
  const [projects, setProjects] = useState<RecentProjects>({ kind: "loading" });
  const [recent, setRecent] = useState<RecentAgentConversation[]>([]);
  const [recentFailed, setRecentFailed] = useState(false);
  const [opening, setOpening] = useState<string>();
  const [error, setError] = useState<string>();
  const [expanded, setExpanded] = useState<string>();
  const conversationGroup = useId();
  const canResume = Boolean(onOpenConversation);

  useEffect(() => {
    let active = true;
    void listProjectLibrary({ cursor: null, limit: 5 }).then(
      page => { if (active) setProjects({ kind: "ready", items: page.items }); },
      () => { if (active) setProjects({ kind: "error" }); },
    );
    if (canResume) void readRecentAgentConversations().then(
      rows => { if (active) { setRecent(rows); setRecentFailed(false); } },
      () => { if (active) setRecentFailed(true); },
    );
    return () => { active = false; };
  }, [attempt, canResume]);

  const open = async (project: ProjectLibrarySummary) => {
    if (busy || opening || project.id === currentProject.id) return;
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

  const resume = async (link: AgentConversationLink) => {
    if (busy || opening || !onOpenConversation) return;
    setOpening(link.project.id);
    setError(undefined);
    try {
      await onOpenConversation(link);
    } finally {
      setOpening(undefined);
    }
  };

  const savedProjects = projects.kind === "ready" ? projects.items : [];
  const otherProjects = savedProjects.filter(project => project.id !== currentProject.id);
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
    {projects.kind === "ready" && (otherProjects.length === 0 ? <p>No other saved projects</p> :
      <ul>{otherProjects.map(project => <li key={project.id}>
        <div className="assistant-recent-project-row">
        <button type="button" className="button compact assistant-recent-project"
          aria-disabled={Boolean(opening) || busy || undefined}
          data-studio-tooltip={project.title} onClick={() => void open(project)}>
          <bdi>{project.title}</bdi>
          {opening === project.id && <span role="status">Opening…</span>}
        </button>
        {onOpenConversation && <button type="button" className="icon-button assistant-recent-disclosure"
          aria-label={"Conversations for " + project.title}
          aria-expanded={expanded === project.id} aria-controls={conversationGroup + project.id}
          onClick={() => setExpanded(current => current === project.id ? undefined : project.id)}>
          <ChevronDown size={16} aria-hidden="true" />
        </button>}
        </div>
        <div id={conversationGroup + project.id} hidden={expanded !== project.id}>
          {expanded === project.id && onOpenConversation &&
            <RecentConversations key={project.generation} project={project} disabled={busy || Boolean(opening)} onResume={resume} />}
        </div>
      </li>)}</ul>)}
    {onOpenConversation && recent.length > 0 && <div className="assistant-recent-conversations">
      <h3>Recent conversations</h3>
      <ul aria-label="Recent conversations">{recent.map(item => {
        const { id, generation } = item.link.project;
        const knownProject = [currentProject, ...savedProjects].find(project => project.id === id && project.generation === generation);
        return <li key={item.link.id}>
          <button type="button" className="button compact assistant-conversation-open"
            aria-label={"Resume recent conversation " + item.title} aria-disabled={busy || Boolean(opening) || undefined}
            onClick={() => void resume(item.link).catch(() => setError("Could not resume the saved conversation. Try opening its project."))}>
            <bdi>{item.title}</bdi>
            <small>{knownProject?.title ?? item.projectTitle ?? "Saved project"}</small>
          </button>
        </li>;
      })}</ul>
    </div>}
    {recentFailed && <div className="assistant-recent-conversations">
      <p role="alert">Recent conversations could not be loaded.</p>
      <button type="button" className="button compact" onClick={() => setAttempt(value => value + 1)}>Retry conversations</button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
