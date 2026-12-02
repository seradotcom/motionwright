import type { VisualToken } from "./types";

const SAFE_AREA_INSET = "safe-area-inset";

function parseInset(value: string): number {
  if (!value.endsWith("%") || !/^(?:[0-9]|[1-4][0-9])%$/.test(value))
    throw new Error("safe-area-inset must be a whole percentage from 0% to 49%.");
  return Number(value.slice(0, -1));
}

export function visualLayoutInset(tokens: readonly VisualToken[] | undefined): number | null {
  const token = tokens?.find(item => item.name === SAFE_AREA_INSET);
  return token ? parseInset(token.value) : null;
}

export function validateVisualLayoutTokens(tokens: unknown = []): void {
  if (!Array.isArray(tokens) || tokens.length > 256) throw new Error("Layout tokens must contain at most 256 entries.");
  if (!tokens.length) return;
  const roles = new Set<string>();
  const bytes = new TextEncoder();
  for (const token of tokens) {
    if (!token || typeof token !== "object" || Object.keys(token).length !== 2
      || !Object.hasOwn(token, "name") || !Object.hasOwn(token, "value")
      || typeof token.name !== "string" || !token.name.trim() || bytes.encode(token.name).length > 128
      || typeof token.value !== "string" || !token.value.trim() || bytes.encode(token.value).length > 1024) {
      throw new Error("Each layout token needs a bounded role name and value.");
    }
    if (roles.has(token.name)) throw new Error("Layout role names must be unique.");
    roles.add(token.name);
    if (token.name === SAFE_AREA_INSET) parseInset(token.value);
  }
}
