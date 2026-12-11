# CLAUDE.md

KiteTasks' remote MCP server, the Worker behind `https://mcp.kitetasks.com/mcp`. What it
is and how to run it: `README.md`. Deploys, secrets, the reviewer sign-in, the rate limit
and directory listings: `OPERATIONS.md`.

- **Backlog.** The owner tracks this repo's work in the private KiteTasks backlog. Use the
  `backlog` skill with `--repo ~/Projects/KiteTasks` for every read and write; there is no
  backlog in this repo.
- **Deploy** with `pnpm run deploy` (Cloudflare, `wrangler.jsonc`). Never set
  `FORCE_ACCESS_TOKEN_TTL` in production.
- **Public repo.** Never commit secrets, `.dev.vars`, or anything about the owner's other
  projects.
