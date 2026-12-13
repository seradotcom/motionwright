/**
 * Agents the Studio knows how to set up. Data only: labels, where the setup
 * goes and the exact snippet. A client whose setup is not verified is not
 * listed; "Other MCP client" covers it.
 */
export type SetupClientId = "claude-code" | "codex" | "gemini-cli" | "opencode" | "other";
export type SetupClient = { id: SetupClientId; label: string };
/** Either one block to copy, or labelled values copied one by one. */
export type SetupSnippet = { where: string; text: string; fields?: readonly { label: string; value: string }[] };

export const setupClients: readonly SetupClient[] = [
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "gemini-cli", label: "Gemini CLI" },
  { id: "opencode", label: "opencode" },
  { id: "other", label: "Other MCP client" },
];

export const connectionEnv = "MOTIONWRIGHT_CONNECTION";
export const serverName = "motionwright";

/** Single quotes keep Windows backslashes literal in TOML. */
const tomlLiteral = (value: string) => value.includes("'") ? JSON.stringify(value) : "'" + value + "'";
/** Backslashes stay as typed: Windows shells read them literally inside double quotes. */
const shellQuote = (value: string) => "\"" + value.replace(/"/g, "\\\"") + "\"";

export function setupSnippet(client: SetupClientId, command: string, key: string): SetupSnippet {
  switch (client) {
    case "claude-code":
      return {
        where: "Run this in a terminal.",
        text: "claude mcp add --scope user --env " + connectionEnv + "=" + key + " " + serverName + " -- " + shellQuote(command),
      };
    case "codex":
      return {
        where: "Add this to ~/.codex/config.toml.",
        text: ["[mcp_servers." + serverName + "]", "command = " + tomlLiteral(command), "",
          "[mcp_servers." + serverName + ".env]", connectionEnv + " = \"" + key + "\""].join("\n"),
      };
    case "gemini-cli":
      return {
        where: "Add this under mcpServers in ~/.gemini/settings.json.",
        text: JSON.stringify({ [serverName]: { command, env: { [connectionEnv]: key } } }, null, 2),
      };
    case "opencode":
      return {
        where: "Add this under mcp in opencode.json.",
        text: JSON.stringify({ [serverName]: { type: "local", command: [command], environment: { [connectionEnv]: key }, enabled: true } }, null, 2),
      };
    case "other":
      return {
        where: "Register a stdio MCP server with this command and environment variable.",
        text: ["Command: " + command, "Environment variable: " + connectionEnv, "Value: " + key].join("\n"),
        fields: [
          { label: "Command", value: command },
          { label: "Environment variable", value: connectionEnv },
          { label: "Value", value: key },
        ],
      };
  }
}

/** What the person tells their agent once it is set up. */
export const headlessPrompt = "Check Motionwright for my requests and propose the changes.";

/** The first thing the person asks a new agent: its answer is the first contact the Studio waits for. */
export const verifyPrompt = "Check that Motionwright is connected.";

/** The setup client for an agent found on this computer, if its setup is verified. */
export const setupClientFor = (detectedId: string): SetupClient | undefined =>
  setupClients.find(client => client.id === detectedId && client.id !== "other");
