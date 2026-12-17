# KiteTasks MCP server

![CI](https://github.com/Kitetasks/kitetasks-mcp/actions/workflows/ci.yml/badge.svg)
[![mcptry](https://mcptry.com/badge/com.kitetasks/google-tasks-calendar)](https://mcptry.com/servers/com.kitetasks/google-tasks-calendar)
[![Kitetasks/kitetasks-mcp MCP server](https://glama.ai/mcp/servers/Kitetasks/kitetasks-mcp/badges/score.svg)](https://glama.ai/mcp/servers/Kitetasks/kitetasks-mcp)
[![AllMCPs Verified](https://allmcps.com/api/badge/kitetasks-for-google-tasks)](https://allmcps.com/mcp/kitetasks-for-google-tasks?verify=9385a040-3882-4489-88bc-1baaf46e1798)
[![Listed in Awesome MCP Servers](https://sagargupta.online/awesome-mcp-servers/badge.svg)](https://github.com/Sagargupta16/awesome-mcp-servers)

The remote [MCP](https://modelcontextprotocol.io) server behind
[KiteTasks](https://kitetasks.com): it lets AI apps plan your day from Google Calendar
and Google Tasks, and capture and organize your tasks. It runs on Cloudflare Workers at
`https://mcp.kitetasks.com/mcp`, signs you in with your Google account (OAuth), and is
free to use. It reads Google Tasks and changes them only when you ask; it reads Google
Calendar and never changes it.

## Connect

Add `https://mcp.kitetasks.com/mcp` as a remote MCP server (streamable HTTP) in any app
that supports remote servers with OAuth: Claude, ChatGPT, Cursor, VS Code and others. The
app opens a Google sign-in; allow Google Tasks, and Google Calendar if you want day plans
that fit around your meetings.

In Gemini CLI, this repo is an extension:

```sh
gemini extensions install https://github.com/Kitetasks/kitetasks-mcp
```

Then run `/mcp auth kitetasks` inside Gemini CLI to sign in.

Step-by-step setup for Claude, ChatGPT, Claude Code and Codex is on
[kitetasks.com/mcp](https://kitetasks.com/mcp).

It is listed in the [MCP Registry](https://registry.modelcontextprotocol.io) as
`com.kitetasks/google-tasks-calendar`.

## Tools

| Tool | What it does |
|------|--------------|
| `plan_day` | Plans a day: that day's events from the calendars you have ticked, the free gaps between them, and your open tasks in a suggested order. Read only. |
| `list_accounts` | The signed-in Google account. |
| `list_task_lists` | Your task lists, with their ids. |
| `list_tasks` | Open (and optionally completed) tasks, from one list or all of them. |
| `search_tasks` | Finds tasks by words in their title or notes. |
| `create_task` | Creates a task, with notes, a due date, a reminder time and a priority, or as a subtask. |
| `create_tasks` | Creates up to 40 tasks in one call, subtasks included: turn notes or a plan into tasks. |
| `update_task` | Changes a task's title, notes, due date, reminder time, priority or status. |
| `complete_task` | Marks a task done, with its open subtasks. |
| `delete_task` | Deletes a task and its subtasks. |
| `move_task` | Moves a task to another position, parent or list. |
| `create_task_list` | Creates a task list. |
| `rename_task_list` | Renames a task list. |

Reminder times and priorities are KiteTasks features stored in the task's notes,
so the tasks stay ordinary Google Tasks. `plan_day` and `create_tasks` exist only on this
hosted server; the rest match the MCP server built into the KiteTasks Mac app.

## Privacy

What the server stores and for how long: [kitetasks.com/privacy](https://kitetasks.com/privacy)
("Connecting AI Apps"). To remove every AI app you have connected, open
[mcp.kitetasks.com/disconnect](https://mcp.kitetasks.com/disconnect).

## Run it locally

You need Node 24 or later and pnpm (`corepack enable` provides the version in
`package.json`).

1. `pnpm install`.
2. In a Google Cloud project, enable the Google Tasks API and the Google Calendar API.
   Set up the OAuth consent screen and, while it is in testing, add your Google account
   as a test user. Then create an OAuth client of type *Web application* with the
   redirect URIs `http://localhost:8788/callback` and
   `http://localhost:8788/disconnect/callback`.
3. `cp .dev.vars.example .dev.vars` and fill in the client id and secret. Keep its
   `MCP_RESOURCE_URL` line: it overrides the production URL in `wrangler.jsonc`.
4. `pnpm dev`. The MCP endpoint is `http://localhost:8788/mcp`. Keep port 8788: every
   token is bound to `MCP_RESOURCE_URL`, and on another port the Worker stops
   publishing its resource metadata.
5. `npx @modelcontextprotocol/inspector@latest`, enter that URL, choose Streamable HTTP,
   and connect. The Inspector walks through sign-in.

To test token refresh, uncomment `FORCE_ACCESS_TOKEN_TTL=60` in `.dev.vars` and restart.

## Checks

- `pnpm test`: unit suites, in Node, with Google mocked.
- `pnpm compile`: type check.

Some files port Swift code from the KiteTasks app, which lives in a private repo ("the app
repo" in comments). The drift tests compare against it when `KITETASKS_APP_REPO` points
at a checkout (default `~/Projects/KiteTasks`) and skip otherwise. The notes-block
fixtures in `test/fixtures/notes-extension/` are a copy of the app repo's. `fixtures-drift` fails when the two differ; copy the app repo's folder over
this one to fix it. `catalog-drift` does the same for tool names and parameters.

## Operating

How the hosted server is deployed and run: [OPERATIONS.md](OPERATIONS.md).

## License

[MIT](LICENSE)
