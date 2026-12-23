export type Theme = "dark" | "light";
export const THEME_STORAGE_KEY = "motionwright.theme";

export function preferredTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "dark" || stored === "light") return stored;
  } catch {
    // Local storage may be unavailable in hardened or private WebViews.
  }
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
