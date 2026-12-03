import type { CanvasTextRun } from "./types";

export function parseCanvasTextRuns(value: unknown, allowLayoutBreaks = false): CanvasTextRun[] {
  if (!Array.isArray(value) || value.length > 32) throw new Error("Use up to 32 inline text runs.");
  let bytes = 0;
  const forbiddenControls = allowLayoutBreaks ? /[\x00-\x09\x0b-\x1f\x7f-\x9f]/ : /[\x00-\x1f\x7f-\x9f]/;
  const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  for (const run of value) {
    if (!run || typeof run !== "object" || Object.keys(run).length !== 3 ||
      !Object.hasOwn(run, "text") || !Object.hasOwn(run, "weight") || !Object.hasOwn(run, "color") ||
      typeof run.text !== "string" || run.text.length === 0 || forbiddenControls.test(run.text) ||
      (run.weight !== null && ![400, 500, 600, 700].includes(run.weight)) ||
      (run.color !== null && (typeof run.color !== "string" || !/^#[0-9a-f]{6}$/i.test(run.color))))
      throw new Error("Use single-line text, a pinned weight and an RGB hex color for each run.");
    const encoded = encoder.encode(run.text);
    if (decoder.decode(encoded) !== run.text) throw new Error("Select whole Unicode characters.");
    bytes += encoded.length;
  }
  if (bytes > 4096) throw new Error("Inline text must fit within 4,096 UTF-8 bytes.");
  return value as CanvasTextRun[];
}

export function canvasInlineTextIssue(kind: string, text: string | null, runs: unknown, allowLayoutBreaks = false): string | null {
  try {
    const parsed = parseCanvasTextRuns(runs, allowLayoutBreaks);
    if (parsed.length && (kind !== "text" || parsed.map(run => run.text).join("") !== text))
      return "Canvas inline formatting needs review when its exact text changes.";
    return null;
  } catch (reason) { return reason instanceof Error ? reason.message : String(reason); }
}

export function formatCanvasTextSelection(
  source: string, runs: CanvasTextRun[], start: number, end: number,
  weight: number | null, color: string | null,
): CanvasTextRun[] {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= end || end > source.length)
    throw new Error("Select text before formatting it.");
  const issue = canvasInlineTextIssue("text", source, runs);
  if (issue) throw new Error(issue);
  const result: CanvasTextRun[] = [];
  const append = (text: string, weight: number | null, color: string | null) => {
    if (!text) return;
    const last = result.at(-1);
    if (last && last.weight === weight && last.color === color) last.text += text;
    else result.push({ text, weight, color });
  };
  let offset = 0;
  for (const run of runs.length ? runs : [{ text: source, weight: null, color: null }]) {
    const next = offset + run.text.length;
    const left = Math.min(next, Math.max(offset, start));
    const right = Math.max(left, Math.min(next, end));
    append(source.slice(offset, left), run.weight, run.color);
    append(source.slice(left, right), weight, color);
    append(source.slice(right, next), run.weight, run.color);
    offset = next;
  }
  return result.some(run => run.weight !== null || run.color !== null) ? parseCanvasTextRuns(result) : [];
}
