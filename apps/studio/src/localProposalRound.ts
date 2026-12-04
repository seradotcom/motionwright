import { useEffect, useState } from "react";
import { sameValue } from "./creativeProduction";
import { projectionUuid } from "./projectMutation";
import type { Change, Project, ProposalSet } from "./types";

export type OfferLocalProposalRound = (
  change: Extract<Change, { type: "add_proposal_set" }>, beforeDispatch: () => Promise<void>,
) => Promise<Project>;

const prefix = "motionwright.local-proposal-round/1/";

interface RoundIntent {
  baseRevision: number;
  setId: string;
  digest: string;
}

function parseIntent(raw: string): RoundIntent | null {
  if (raw.length > 180) return null;
  try {
    const value = JSON.parse(raw) as RoundIntent | null;
    if (!value || !Number.isSafeInteger(value.baseRevision) || value.baseRevision < 0 ||
      !projectionUuid(value.setId) ||
      typeof value.digest !== "string" || !/^[a-f0-9]{64}$/.test(value.digest)) return null;
    return value;
  } catch {
    return null;
  }
}

async function roundDigest(set: ProposalSet): Promise<string> {
  // Choice can be recorded later. Everything else must identify the original offer.
  const canonical = JSON.stringify({ ...set, selected: null }, (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : value);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

function clearIntent(key: string, raw: string): boolean {
  if (localStorage.getItem(key) !== raw) return false;
  localStorage.removeItem(key);
  return true;
}

export function useLocalProposalRound(
  project: Project, sceneId: string, kind: "story" | "visual", saving: boolean,
  offer: OfferLocalProposalRound, onSaved: (id: string) => void,
) {
  const key = prefix + JSON.stringify([project.id, project.generation, project.active_branch, sceneId, kind]);
  const [pending, setPending] = useState(() => {
    try { return localStorage.getItem(key) !== null; }
    catch { return false; }
  });
  const [recovery, setRecovery] = useState<string | null>(null);

  useEffect(() => {
    if (!pending || saving) return;
    let current = true;
    async function recover() {
      const raw = localStorage.getItem(key);
      if (raw === null) {
        setPending(false);
        return;
      }
      const intent = parseIntent(raw);
      if (!intent || project.revision <= intent.baseRevision) return;
      const original = project.proposal_sets.find(set => set.id === intent.setId);
      if (original && (original.base_revision !== intent.baseRevision || await roundDigest(original) !== intent.digest))
        return;
      if (!current || !clearIntent(key, raw)) return;
      setPending(false);
      if (original) {
        onSaved(original.id);
        setRecovery("Recovered the original saved round. " + original.proposals.length +
          " of " + original.search_budget.candidates + " candidate slots used. This round is closed.");
      }
    }
    // An unreadable or mismatched record stays pending.
    void recover().catch(() => {});
    return () => { current = false; };
  }, [key, onSaved, pending, project, saving]);

  async function save(set: ProposalSet) {
    setRecovery(null);
    let retained: string | null = null;
    const saved = await offer({ type: "add_proposal_set", proposal_set: set }, async () => {
      const digest = await roundDigest(set);
      if (localStorage.getItem(key) !== null) {
        setPending(true);
        throw new Error("An original round is awaiting confirmation.");
      }
      const intent: RoundIntent = { baseRevision: project.revision, setId: set.id, digest };
      const raw = JSON.stringify(intent);
      localStorage.setItem(key, raw);
      retained = raw;
      setPending(true);
    });
    const observed = saved.proposal_sets.find(entry => entry.id === set.id);
    if (saved.id !== project.id || saved.generation !== project.generation || saved.active_branch !== project.active_branch ||
      saved.revision !== project.revision + 1 || !sameValue(observed, set))
      throw new Error("The saved proposal set could not be confirmed.");
    if (retained !== null && clearIntent(key, retained)) setPending(false);
    onSaved(set.id);
  }

  return { save, pending, recovery };
}
