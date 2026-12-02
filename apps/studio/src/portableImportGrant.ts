// The source harness shares the same contract without loading Desktop IPC.
export async function portableImportGrantSubject(path: string, fingerprint: string): Promise<string> {
  const source = path.trim();
  const encoder = new TextEncoder();
  if (!source || encoder.encode(source).length > 2_048 || /\p{Cc}/u.test(source)) {
    throw new Error("The original portable path exceeds its local permission scope.");
  }
  const tuple = JSON.stringify(["motionwright.portable-import-grant/1", source, fingerprint]);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(tuple)));
  return "portable-import:v1:" + Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}
