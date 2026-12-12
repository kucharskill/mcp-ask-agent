# Ask Agent

Use Claude Code or Antigravity from one MCP client. Ask a question, resume a saved conversation after a restart and choose what the agent can do on each turn.

## Connect your MCP client

Install Node.js 22.18 or later with npx and at least one CLI: [Claude Code](https://code.claude.com/docs/en/setup) or [Antigravity](https://antigravity.google/docs/cli/reference/). Check that the server starts:

```sh
npx -y --prefer-online mcp-ask-agent@latest --version
```

The command prints the installed version. To start the server over stdio, omit `--version`:

```json
{
  "mcpServers": {
    "ask-agent": {
      "command": "npx",
      "args": ["-y", "--prefer-online", "mcp-ask-agent@latest"]
    }
  }
}
```

On Windows, use `npx.cmd` if your client requires it. The first launch downloads dependencies from npm. If the server cannot find a CLI, set `CLAUDE_CLI_PATH` or `AGY_CLI_PATH` to its absolute path. `CLAUDE_CLI_PATH` takes precedence over `CLAUDE_CLI_NAME`.

Call `status` with `{}` for Claude Code or `{"agent":"antigravity"}` for Antigravity. If the selected CLI is installed and signed in, expect `available` and `loggedIn` to be `true` and `version` to show the CLI version. Use your own CLI credentials. Provider limits and charges apply. For applications built with the [Agent SDK](https://platform.claude.com/docs/en/agent-sdk/overview), [Anthropic](https://code.claude.com/docs/en/legal-and-compliance) recommends an API key or a supported cloud provider.

## Ask a question

Call `prompt` with `{"agent":"antigravity","message":"Remember the word amber."}`. Keep the returned `sessionId`. To continue, send `{"agent":"antigravity","sessionId":"<returned ID>","message":"Which word did I give you?"}`. Omit `sessionId` for an independent answer.

| Tool | Arguments | Result |
| --- | --- | --- |
| `status` | None required | `available`, `version`, `loggedIn`. A null value means the check was inconclusive. |
| `login` | None required | Runs `claude auth login` or `agy login` locally and returns the updated status. Complete sign-in in your browser. Allow over five minutes for the MCP timeout. This can switch accounts. |
| `sessions` | Optional `workFolder` for Claude only | A `sessions` array with `sessionId`, `title`, `updatedAt` and, when available, `workFolder`. Antigravity lists conversations across projects and rejects folder filters. |
| `prompt` | Required `message`. Optional `sessionId`, `model`, `workFolder`, `permissionMode` | `answer`, native `sessionId` and, when confirmed by the reply, `model`. |

All four tools accept `agent`: `claude` (default) or `antigravity`. Results are available as `structuredContent` and JSON text.

- Resume with the same agent and its native ID. For Antigravity this is the CLI conversation ID, not a key from a separate MCP server. Each CLI manages its own history and credentials.
- Use an absolute path to an existing directory for `workFolder`. The default is the server's working directory. Claude uses the saved folder on resume when available. For Antigravity, repeat the folder on each call.
- Set `model` to request a specific model. Otherwise Claude reuses the most recent confirmed reply model when available. Antigravity handles model selection itself.

## Set permissions for one turn

Only connect trusted clients. A client can request file changes or command execution. Choose the working directory explicitly for these operations.

| `permissionMode` | Effect |
| --- | --- |
| `plan` (default) | Claude has no built-in tools. Antigravity can inspect files. Ask Agent requests plan mode and denies file writes, shell commands, MCP calls and browser execution. Start the message with ordinary text, not a slash command. |
| `acceptEdits` | Approve workspace edits. Claude can also approve some filesystem commands. |
| `auto` | The provider evaluates actions. Availability depends on the CLI, model, account and platform. |
| `bypassPermissions` | Skip ordinary approval prompts, including for writes and commands. Use only in a trusted, isolated environment. Provider policies still apply. |

For example, after reviewing a plan, send `{"agent":"claude","sessionId":"<returned ID>","message":"Apply the agreed change.","permissionMode":"acceptEdits"}`. Omit `permissionMode` on the next call to return to `plan`, even in the same conversation.

Ask Agent reports a rejected mode or a detected fallback instead of retrying with other permissions. [Claude permissions](https://code.claude.com/docs/en/agent-sdk/permissions) and [Antigravity modes](https://antigravity.google/docs/cli/modes/) differ. Antigravity reports the approval policy separately from the execution mode. Its CLI may only report a mode change as a warning.
