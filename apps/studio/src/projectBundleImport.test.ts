import { describe, expect, it, vi } from "vitest";
import { importProjectBundle } from "./api";
import {
  BUNDLE_IMPORT_PREFIX, checkedBundlePlan, discardBundleImportCopy, importBundleWithRetainedPlan, PortableImportGrantError,
  readBundleImports, recoverRetainedBundleImport,
} from "./projectBundleImport";
import type { ProjectionRevision } from "./projectMutation";
import type { PortableBundlePlan } from "./types";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

function memory() {
  const entries = new Map<string, string>();
  return { entries, get length() { return entries.size; }, key: (index: number) => [...entries.keys()][index] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); } };
}
const projectId = "11111111-1111-4111-8111-111111111111";
const sourceGeneration = "22222222-2222-4222-8222-222222222222";
const generation = "33333333-3333-4333-8333-333333333333";
const operationId = "44444444-4444-4444-8444-444444444444";
const plan: PortableBundlePlan = { project_id: projectId, title: "Original portable project",
  source_generation: sourceGeneration, revision: "7", event_count: 7, blob_count: 2,
  total_blob_bytes: "4096", rotates_generation: true, fingerprint: "a".repeat(64) };
const project = { project_id: projectId, generation, revision: "7" };
const committed = { operation_id: operationId, project_id: projectId, generation, fingerprint: plan.fingerprint };

describe("portable import continuity and readonly reconciliation", () => {
  it("accepts a bounded renderer roster from the exact source inspection", () => {
    const inspected = { ...plan, required_renderers: ["motion-canvas", "manim-community"] };
    expect(checkedBundlePlan(inspected)).toEqual(inspected);
    expect(checkedBundlePlan(plan)).toEqual(plan);
    for (const required_renderers of [
      ["not-a-renderer"], ["mlt", "mlt"], "motion-canvas", [null],
    ]) {
      expect(() => checkedBundlePlan({ ...plan, required_renderers })).toThrow("incomplete or unsupported");
    }
  });

  it("bounds external material labels and keeps the original recovery identity", async () => {
    const storage = memory();
    const external_materials = {
      fonts: ["Alternate Text"], native_editors: ["Alternate native editor"],
      omitted_fonts: 2, omitted_editors: 0,
    };
    const inspected = { ...plan, external_materials };
    expect(checkedBundlePlan(inspected)).toEqual(inspected);
    for (const malformed of [
      { fonts: ["\n"] }, { fonts: ["x".repeat(257)] }, { fonts: ["duplicate", "duplicate"] },
      { native_editors: Array.from({ length: 17 }, (_, i) => String(i)) }, { omitted_fonts: -1 },
      { source_path: "/unexpected" },
    ]) {
      expect(() => checkedBundlePlan({ ...plan, external_materials: { ...external_materials, ...malformed } }))
        .toThrow("incomplete or unsupported");
    }
    const { identity } = await importBundleWithRetainedPlan("/original", inspected, async () => project, storage);
    expect(identity).toEqual(project);
    expect(readBundleImports(storage).copies[0].value?.plan).toEqual(plan);
  });

  it("binds the import grant to the exact inspected fingerprint and path", async () => {
    const path = '/portable/Edición "original".motionwright';
    const expectedSubject = "portable-import:v1:b3965cce296081ec8f2d5d400320800a3470d56e78683df37a179942c7954802";
    const token = "55555555-5555-4555-8555-555555555555";
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    invokeMock.mockResolvedValueOnce({ token }).mockResolvedValueOnce(project);
    const beforeDispatch = vi.fn(() => expect(invokeMock).toHaveBeenCalledTimes(1));
    try {
      await expect(importProjectBundle(path, plan.fingerprint, beforeDispatch)).resolves.toEqual(project);
      expect(invokeMock).toHaveBeenNthCalledWith(1, "issue_effect_grant", {
        request: {
          effect: "import_local", project_id: null, generation: null, revision: null,
          subject: expectedSubject,
        },
      });
      expect(invokeMock).toHaveBeenNthCalledWith(2, "import_project_bundle", {
        request: { path, fingerprint: plan.fingerprint, effect_grant: token },
      });
    } finally {
      vi.unstubAllGlobals();
      invokeMock.mockReset();
    }
  });
  it("retains the exact inspection before dispatch and removes it only after explicit admission", async () => {
    const storage = memory();
    const dispatch = vi.fn(async (path: string, fingerprint: string) => {
      const { copies } = readBundleImports(storage);
      expect(copies).toHaveLength(1); expect(copies[0].value?.plan).toEqual(plan);
      expect(path).toBe("/portable/original"); expect(fingerprint).toBe(plan.fingerprint);
      return project;
    });
    const result = await importBundleWithRetainedPlan(" /portable/original ", plan, dispatch, storage);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(readBundleImports(storage).copies).toHaveLength(1);
    discardBundleImportCopy(result.copy, storage);
    expect(readBundleImports(storage).copies).toEqual([]);
  });

  it("requires the bounded original identity and preserves exact decimal revisions", async () => {
    const revision = "18446744073709551615";
    const inspected = { ...plan, revision };
    const identity = { ...project, revision };
    const accepted = await importBundleWithRetainedPlan("/original", inspected, async () => identity, memory());
    expect(accepted.identity).toEqual(identity);

    for (const invalid of [
      { ...identity, revision: Number(revision) },
      { ...identity, revision: "18446744073709551614" },
      { ...identity, generation: sourceGeneration },
      { ...identity, project_id: generation },
      { ...identity, scenes: [] },
    ]) {
      const storage = memory();
      await expect(importBundleWithRetainedPlan("/original", inspected,
        async () => invalid as ProjectionRevision, storage)).rejects.toThrow("does not match");
      expect(readBundleImports(storage).copies).toHaveLength(1);
    }
  });

  it("a lost reply keeps one copy and only reads the original commit without another grant or import", async () => {
    const storage = memory(), dispatch = vi.fn(async () => { throw new Error("reply lost after commit"); });
    await expect(importBundleWithRetainedPlan("/portable/original", plan, dispatch, storage)).rejects.toThrow("reply lost");
    const copy = readBundleImports(storage).copies[0];
    const read = vi.fn(async () => null);
    expect(await recoverRetainedBundleImport(copy, read, storage)).toBeNull();
    expect(await recoverRetainedBundleImport(copy, read, storage)).toBeNull();
    await expect(importBundleWithRetainedPlan("/another", plan, dispatch, storage)).rejects.toThrow("retained portable import");
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledWith("recover_project_bundle_import",
      { request: { project_id: projectId, fingerprint: plan.fingerprint } });
    const recover = vi.fn(async () => committed);
    expect(await recoverRetainedBundleImport(copy, recover, storage))
      .toEqual({ ...committed, inspectedRevision: plan.revision });
    expect(recover).toHaveBeenCalledWith("recover_project_bundle_import",
      { request: { project_id: projectId, fingerprint: plan.fingerprint } });
    expect(storage.getItem(copy.key)).toBe(copy.raw);
  });

  it("preserves another window's replacement when the original grant was declined", async () => {
    const storage = memory();
    const error = new PortableImportGrantError("Portable permission declined");
    let key = "";
    await expect(importBundleWithRetainedPlan("/original", plan, async () => {
      key = storage.key(0)!;
      storage.setItem(key, "another window's original");
      throw error;
    }, storage)).rejects.toBe(error);
    expect(storage.getItem(key)).toBe("another window's original");
  });

  it("retires only an exact pre-commit source refusal and waits for a new inspected action", async () => {
    const storage = memory();
    const refusal = { kind: "portable_import_source_changed", fingerprint: plan.fingerprint };
    const dispatch = vi.fn(async () => { throw refusal; });
    await expect(importBundleWithRetainedPlan("/original", plan, dispatch, storage))
      .rejects.toThrow("Inspect it again");
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(readBundleImports(storage).copies).toEqual([]);

    const inspected = { ...plan, fingerprint: "b".repeat(64) };
    const next = vi.fn(async () => project);
    await importBundleWithRetainedPlan("/original", inspected, next, storage);
    expect(next).toHaveBeenCalledExactlyOnceWith("/original", inspected.fingerprint, expect.any(Function));
  });

  it("preserves an uncertain or changed retained copy despite a similar refusal", async () => {
    for (const refusal of [
      { kind: "portable_import_source_changed", fingerprint: "b".repeat(64) },
      { kind: "portable_import_source_changed", fingerprint: plan.fingerprint, unknown: true },
      "The portable backup changed. Inspect it again before importing.",
    ]) {
      const storage = memory();
      await expect(importBundleWithRetainedPlan("/original", plan, async () => {
        throw refusal;
      }, storage)).rejects.toEqual(refusal);
      expect(readBundleImports(storage).copies).toHaveLength(1);
    }

    const storage = memory();
    let key = "";
    await expect(importBundleWithRetainedPlan("/original", plan, async () => {
      key = storage.key(0)!;
      storage.setItem(key, "other retained bytes");
      throw { kind: "portable_import_source_changed", fingerprint: plan.fingerprint };
    }, storage)).rejects.toThrow("changed");
    expect(storage.getItem(key)).toBe("other retained bytes");
  });

  it("storage failure prevents all import authority and dispatch", async () => {
    const storage = memory(), dispatch = vi.fn(async () => project);
    storage.setItem = () => { throw new Error("storage unavailable"); };
    await expect(importBundleWithRetainedPlan("/original", plan, dispatch, storage)).rejects.toThrow("storage unavailable");
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("a changed continuity copy cannot publish or erase a completed reply", async () => {
    const storage = memory();
    let key = "";
    await expect(importBundleWithRetainedPlan("/original", plan, async () => {
      key = storage.key(0)!; storage.setItem(key, "independent retained bytes"); return project;
    }, storage)).rejects.toThrow("changed in another window");
    expect(storage.getItem(key)).toBe("independent retained bytes");
  });

  it("foreign or malformed commit bindings never close an original import", async () => {
    const storage = memory();
    const { copy } = await importBundleWithRetainedPlan("/original", plan, async () => project, storage);
    for (const result of [
      { ...committed, project_id: operationId }, { ...committed, fingerprint: "b".repeat(64) },
      { ...committed, generation: sourceGeneration }, { ...committed, operation_id: "00000000-0000-0000-0000-000000000000" },
      { ...committed, authority: true },
    ]) {
      await expect(recoverRetainedBundleImport(copy, async () => result, storage)).rejects.toThrow("inconsistent");
    }
    expect(storage.getItem(copy.key)).toBe(copy.raw);
    storage.setItem(copy.key, "later bytes");
    expect(() => discardBundleImportCopy(copy, storage)).toThrow("changed");
    expect(storage.getItem(copy.key)).toBe("later bytes");
  });


  it("retains a closed, bounded migration report together with the original inspection", async () => {
    const storage = memory();
    const migration = { ...plan, migration_notes: ["Original captions were retained as source only."] };
    const dispatch = vi.fn(async () => project);
    const result = await importBundleWithRetainedPlan("/original.archive.json", migration, dispatch, storage);
    expect(result.copy.value?.plan.migration_notes).toEqual(migration.migration_notes);
    expect(readBundleImports(storage).copies[0].value?.plan).toEqual(migration);
    for (const invalid of [[], [""], ["x".repeat(513)], [42], Array(25).fill("x")]) {
      expect(() => checkedBundlePlan({ ...plan, migration_notes: invalid })).toThrow("inspection");
    }
    expect(() => checkedBundlePlan({ ...migration, legacy_authority: true })).toThrow("inspection");
  });

  it("invalid inspections and unreadable retained copies cannot enter a fresh import", async () => {
    const storage = memory(), dispatch = vi.fn(async () => project);
    expect(() => checkedBundlePlan({ ...plan, revision: 7 })).toThrow("inspection");
    expect(() => checkedBundlePlan({ ...plan, rotates_generation: false })).toThrow("inspection");
    storage.setItem(BUNDLE_IMPORT_PREFIX + operationId, "{unreadable");
    await expect(importBundleWithRetainedPlan("/original", plan, dispatch, storage)).rejects.toThrow("retained portable import");
    expect(dispatch).not.toHaveBeenCalled();
    expect(readBundleImports(storage).copies[0].raw).toBe("{unreadable");
  });
});
