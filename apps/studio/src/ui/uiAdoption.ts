export type AdoptionCounts = {
  rawButtons: number;
  hexColorsOutsideTokens: number;
  literalFontSizes: number;
};

export type SourceFile = { path: string; text: string };

const RAW_BUTTON = /<button\b/g;
const HEX_COLOR = /#[0-9a-fA-F]{3,8}\b/g;
const LITERAL_FONT_SIZE = /font-size\s*:\s*[0-9.]/g;

function occurrences(text: string, pattern: RegExp) {
  return text.match(pattern)?.length ?? 0;
}

/** Counts markup and styling that bypasses the shared primitives and tokens in `src/ui`. */
export function countAdoption(files: readonly SourceFile[]): AdoptionCounts {
  const counts: AdoptionCounts = { rawButtons: 0, hexColorsOutsideTokens: 0, literalFontSizes: 0 };
  for (const { path, text } of files) {
    if (path.endsWith(".tsx") && !path.startsWith("src/ui/")) counts.rawButtons += occurrences(text, RAW_BUTTON);
    if (path.endsWith(".css") && !path.startsWith("src/ui/tokens/")) {
      counts.hexColorsOutsideTokens += occurrences(text, HEX_COLOR);
      counts.literalFontSizes += occurrences(text, LITERAL_FONT_SIZE);
    }
  }
  return counts;
}
