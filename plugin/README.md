# KiteTasks plugin

The KiteTasks plugin for Grok Build, OpenAI's Plugin Directory and other agents that read
`.grok-plugin/`, `plugin.json` or `.mcp.json`. It connects the free hosted KiteTasks MCP server
and adds two skills:

- `plan-my-day`: plan a day from your open tasks and that day's calendar events, showing each
  meeting, the gaps between them, and which tasks fit where.
- `capture-tasks`: turn notes, an email or a project plan into tasks with due dates, reminder
  times, priorities and subtasks.

Setup for each app is on [kitetasks.com/mcp](https://kitetasks.com/mcp).

## Network and credentials

- The only endpoint is `https://mcp.kitetasks.com/mcp` (streamable HTTP), the server in this
  repo. The plugin runs no local code, scripts or hooks.
- You sign in with Google through OAuth in the browser the first time the server is used. It
  asks for Google Tasks (read and write) and, optionally, Google Calendar (read only). No API
  key or token is stored in the plugin.
- Tasks and events are read or changed only when you ask, and the server keeps no copy of them.
  [Privacy policy](https://kitetasks.com/privacy).

## License

MIT, like the rest of the repo.
