import { useEffect, useReducer, useRef } from "react";
import type { Project } from "./types";
import type { AssistantAssetReference, AssistantBrandReference, AssistantPlanningProposal, AssistantReference } from "./assistantExchange";

type ComposerReference = AssistantReference & { label: string };
type PreparedRequest = { text: string; raw: string; scene: string; scope: string; playhead: number; revision: number; references: string[] };

export type AssistantComposer = {
  intention: string; requests: PreparedRequest[]; references: ComposerReference[];
  historyOpen?: boolean; brand?: AssistantBrandReference;
  assetReferences?: AssistantAssetReference[];
  planningProposals?: Array<{ id: string; proposal: AssistantPlanningProposal }>;
};

type ConversationProject = Pick<Project, "id" | "generation" | "active_branch">;
export type AgentConversationLink = { id: string; project: ConversationProject };
export type SavedAgentConversation = {
  link: AgentConversationLink;
  title: string;
  draft: string;
  requests: Array<Pick<PreparedRequest, "text" | "scene" | "scope" | "revision">>;
  proposals: string[];
};

const emptyComposer: AssistantComposer = { intention: "", requests: [], references: [] };
const storeName = "conversations";

type Conversation = { id: string; scope: string; composer: AssistantComposer; savedAt: number; version: number };
type Session = {
  activeId: string;
  lastActivity: number;
  conversations: Map<string, Conversation>;
  saving: Set<string>;
  loadFailed: boolean;
  failures: Map<string, "conflict" | "unavailable">;
};

function openConversationStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("motionwright-agent", 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName, { keyPath: "id" }).createIndex("scope", "scope");
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error("Conversation storage is busy.")); };
  });
}

async function loadConversations(range: IDBKeyRange | string) {
  const database = await openConversationStore();
  try {
    return await new Promise<Conversation[]>((resolve, reject) => {
      const transaction = database.transaction(storeName);
      const read = transaction.objectStore(storeName).index("scope").getAll(range);
      transaction.oncomplete = () => resolve(read.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { database.close(); }
}

async function loadConversation(id: string): Promise<Conversation | undefined> {
  const database = await openConversationStore();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName);
      const read = transaction.objectStore(storeName).get(id);
      transaction.oncomplete = () => resolve(read.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { database.close(); }
}

async function saveConversation(conversation: Conversation): Promise<boolean> {
  const database = await openConversationStore();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, "readwrite");
      const store = transaction.objectStore(storeName);
      const current = store.get(conversation.id) as IDBRequest<Conversation | undefined>;
      let matches = false;
      current.onsuccess = () => {
        const saved = current.result;
        matches = saved ? saved.scope === conversation.scope && saved.version === conversation.version : conversation.version === 0;
        if (matches) store.put({ ...conversation, version: conversation.version + 1 });
      };
      transaction.oncomplete = () => resolve(matches);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { database.close(); }
}

function createConversation(scope: string, composer = emptyComposer): Conversation {
  return { id: crypto.randomUUID(), scope, composer, savedAt: Date.now(), version: 0 };
}

function conversationTitle(composer: AssistantComposer) {
  const text = composer.requests[0]?.text ?? composer.intention;
  return text.trim().replace(/\s+/g, " ").slice(0, 90) || "New conversation";
}

export async function readProjectAgentConversations(project: Pick<Project, "id" | "generation">): Promise<SavedAgentConversation[]> {
  const prefix = JSON.stringify([project.id, project.generation]).slice(0, -1) + ",";
  const rows = await loadConversations(IDBKeyRange.bound(prefix, prefix + "\uffff"));
  return rows.sort((a, b) => b.savedAt - a.savedAt || a.id.localeCompare(b.id)).flatMap(row => {
    const scope: unknown = JSON.parse(row.scope);
    if (!Array.isArray(scope) || scope.length !== 3 || scope[0] !== project.id ||
        scope[1] !== project.generation || typeof scope[2] !== "string") return [];
    const { intention, requests, planningProposals } = row.composer;
    return [{
      link: { id: row.id, project: { id: project.id, generation: project.generation, active_branch: scope[2] } },
      title: conversationTitle(row.composer),
      draft: intention,
      requests: requests.map(({ text, scene, scope, revision }) => ({ text, scene, scope, revision })),
      proposals: planningProposals?.map(({ proposal }) => proposal.kind === "new-scene" ? proposal.name : "Scene order proposal") ?? [],
    }];
  });
}

export function useAgentConversations(scope: string | null, open: boolean, persistent: boolean) {
  const sessions = useRef(new Map<string, Session>());
  const [, redraw] = useReducer((version: number) => version + 1, 0);
  const session = scope ? sessions.current.get(scope) : undefined;

  useEffect(() => {
    if (!scope || !open || sessions.current.has(scope)) return;
    let disposed = false;
    const ready = (stored: Conversation[], loadFailed: boolean) => {
      if (disposed) return;
      const rows = stored.sort((a, b) => b.savedAt - a.savedAt || a.id.localeCompare(b.id));
      const active = rows[0] ?? createConversation(scope);
      if (!rows.length) rows.push(active);
      sessions.current.set(scope, { activeId: active.id, lastActivity: active.savedAt,
        conversations: new Map(rows.map(row => [row.id, row])),
        saving: new Set(), loadFailed, failures: new Map() });
      redraw();
    };
    if (persistent) void loadConversations(scope).then(rows => ready(rows, false), () => ready([], true));
    else ready([], false);
    return () => { disposed = true; };
  }, [scope, open, persistent]);

  async function persist(owner: Session, id: string) {
    if (!persistent || owner.saving.has(id) || owner.failures.get(id) === "conflict") return;
    owner.saving.add(id);
    redraw();
    try {
      let next = owner.conversations.get(id);
      while (next) {
        const { historyOpen: _history, ...composer } = next.composer;
        const saved = await saveConversation({ ...next, composer });
        if (!saved) { owner.failures.set(id, "conflict"); break; }
        const latest = owner.conversations.get(id);
        if (!latest) break;
        owner.conversations.set(id, { ...latest, version: next.version + 1 });
        owner.failures.delete(id);
        if (latest.savedAt === next.savedAt && latest.composer.intention === next.composer.intention
          && latest.composer.requests === next.composer.requests && latest.composer.references === next.composer.references
          && latest.composer.brand === next.composer.brand && latest.composer.assetReferences === next.composer.assetReferences
          && latest.composer.planningProposals === next.composer.planningProposals) break;
        next = owner.conversations.get(id);
      }
    } catch {
      owner.failures.set(id, "unavailable");
    } finally {
      owner.saving.delete(id);
      redraw();
    }
  }

  const active = session?.conversations.get(session.activeId);
  function update(composer: AssistantComposer) {
    if (!session || !active) return;
    const before = session.conversations.get(active.id);
    if (!before) return;
    const changed = before.composer.intention !== composer.intention || before.composer.requests !== composer.requests
      || before.composer.references !== composer.references || before.composer.brand !== composer.brand
      || before.composer.planningProposals !== composer.planningProposals || before.composer.assetReferences !== composer.assetReferences;
    if (changed) session.lastActivity = Math.max(Date.now(), session.lastActivity + 1);
    session.conversations.set(active.id, { ...before, composer, savedAt: changed ? session.lastActivity : before.savedAt });
    if (changed) void persist(session, active.id);
  }

  function start(keepDraft = false) {
    if (!scope || !session) return;
    const row = createConversation(scope, keepDraft && active ? { ...active.composer, historyOpen: true } : emptyComposer);
    session.lastActivity = Math.max(row.savedAt, session.lastActivity + 1);
    session.conversations.set(row.id, { ...row, savedAt: session.lastActivity });
    session.activeId = row.id;
    void persist(session, row.id);
    redraw();
  }

  function select(id: string) {
    const row = session?.conversations.get(id);
    if (!session || !row || id === session.activeId) return;
    session.activeId = id;
    session.conversations.set(id, { ...row, composer: { ...row.composer, historyOpen: true } });
    redraw();
  }

  async function resume(id: string, selected: () => boolean) {
    if (!persistent || !scope || !session) return false;
    const saved = await loadConversation(id);
    if (saved?.scope !== scope || !selected()) return false;
    const local = session.conversations.get(id);
    if (!local || (saved.version > local.version && !session.saving.has(id) && !session.failures.has(id))) {
      session.conversations.set(id, saved);
    }
    session.activeId = id;
    session.lastActivity = Math.max(session.lastActivity, saved.savedAt);
    redraw();
    return true;
  }

  return {
    id: active?.id ?? null, composer: active?.composer ?? emptyComposer, update, start, select, resume,
    loading: open && !session,
    loadFailed: Boolean(session?.loadFailed),
    writeStatus: active && session ? (session.saving.has(active.id) ? "saving" : session.failures.get(active.id) ?? (active.version > 0 ? "saved" : null)) : null,
    retry: active && session ? () => { void persist(session, active.id); } : undefined,
    index: session ? Array.from(session.conversations.values())
      .sort((a, b) => b.savedAt - a.savedAt || a.id.localeCompare(b.id))
      .map(row => ({ id: row.id, title: conversationTitle(row.composer) })) : [],
  };
}

export type AgentConversations = ReturnType<typeof useAgentConversations>;
