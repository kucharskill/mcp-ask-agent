# Ask Agent

Ask questions from an MCP client, list saved conversations and resume a specific conversation after a restart. Ask Agent runs your local installation of Claude Code.

## Connect your MCP client

Install Node.js 22.18 or later with npx and the [official Claude Code CLI](https://code.claude.com/docs/en/setup). Check that the server starts:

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

On Windows, use `npx.cmd` if your client requires it. The first launch downloads dependencies from npm. If the CLI is outside `~/.local/bin` and your `PATH`, set `CLAUDE_CLI_PATH` to its absolute path. It takes precedence over `CLAUDE_CLI_NAME`.

Call `status` with `{}`. If Claude Code is installed and signed in, expect `available` and `loggedIn` to be `true` and `version` to show the CLI version. Use your own CLI credentials. The provider bills usage directly under [its terms](https://code.claude.com/docs/en/legal-and-compliance). For applications built with the [Agent SDK](https://platform.claude.com/docs/en/agent-sdk/overview), Anthropic recommends an API key or a supported cloud provider.

## Ask a question

Call `prompt` with `{"message":"Remember the word amber."}`. Keep the returned `sessionId`. To continue, send `{"message":"Which word did I give you?","sessionId":"<returned ID>"}`. Omit `sessionId` for an independent answer.

| Tool | Arguments | Result |
| --- | --- | --- |
| `status` | None required | `available`, `version`, `loggedIn`. A null value means the check was inconclusive. |
| `login` | None required | Runs `claude auth login` locally and returns the updated status. Complete the CLI's sign-in in your browser. Allow over five minutes for the MCP timeout. This can switch accounts. |
| `sessions` | Optional `workFolder` | A `sessions` array with `sessionId`, `title`, `updatedAt` and, when available, `workFolder`. Without a filter it lists saved conversations across projects. |
| `prompt` | Required `message`. Optional `sessionId`, `model`, `workFolder` | `answer`, native `sessionId` and, when confirmed by the reply, `model`. |

All four tools accept an optional `agent`. The only supported value is `claude`, the default. Results are available as `structuredContent` and JSON text.

- Use a native ID from `prompt` or `sessions`. An unknown ID returns an error. Claude Code stores the history and manages credentials. Only connect trusted clients that may list and resume local conversations.
- Use an absolute path to an existing directory for `workFolder`. New conversations default to the server's working directory. Resumed conversations use their saved directory when available. Paste the material to review in `message`. The server runs Claude in plan mode with tools, hooks and automatic memory disabled.
- Set `model` to request a specific model. Otherwise the server uses the most recent known reply model in the conversation or the provider's default.
