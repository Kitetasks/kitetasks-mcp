# Operating mcp.kitetasks.com

Notes for whoever runs the hosted server: deploys, secrets, the reviewer sign-in, the rate
limit and the directory listings. To run the server yourself, see the README.

## Production

`pnpm run deploy` publishes the Worker `kitetasks-mcp` at `https://mcp.kitetasks.com/mcp`
(custom domain on the `kitetasks.com` zone; no workers.dev or preview URLs). Grants live
in the KV namespace `kitetasks-mcp-oauth`. Sign-in uses a separate production *Web
application* OAuth client in the KiteTasks GCP project, with the redirect URIs
`https://mcp.kitetasks.com/callback` and `https://mcp.kitetasks.com/disconnect/callback`;
set its values with
`pnpm exec wrangler secret put GOOGLE_CLIENT_ID` and `... GOOGLE_CLIENT_SECRET` (each
`secret put` deploys at once). Never set `FORCE_ACCESS_TOKEN_TTL` there. Logs drop
query strings, which on `/callback` carry Google's one-time code.

Sign-in asks for Google Tasks plus two read-only Calendar scopes,
`calendar.events.readonly` and `calendar.calendarlist.readonly` (`GOOGLE_SCOPE` in
`src/auth/google-oauth.ts`), which `plan_day` uses to read events from the calendars the
person has ticked. The consent page says so. Grants made before the scopes were added
keep working but aren't forced to reconnect: `plan_day` gives them a tasks-only plan with
calendar status `not_connected` until the person reconnects and allows calendar. A person
who unticks the calendar scopes on Google's consent screen gets the same.

`/disconnect` lets a person remove every AI app they connected: Google confirms the
account (`openid email` only), then each of its grants is revoked, taking the stored
Google tokens with it. Google's own grant stays: the client shares the Google project with
the KiteTasks apps, so revoking it would sign the person out of them too. The privacy
policy (kitetasks.com/privacy, "Connecting AI Apps") describes what the Worker stores and
links here.

### Reviewer sign-in

A marketplace that reviews the connector (OpenAI's Plugin Directory) wants a username and
password for a demo account, with no verification step. A Google account can't give that:
Google stops a password sign-in from a machine it has never seen ("unusual sign-in
attempt"), with 2-Step Verification off too. So while a review is open, the consent page
carries a folded "App reviewer?" form (`src/auth/review.ts`). The right username and
password connect the Google test account without Google's sign-in page: the Worker keeps
that account's refresh token and builds the grant a Google sign-in would. Everyone else
signs in with Google as before.

It is on only while all three secrets are set:

1. `pnpm review:token`, on your own computer, in the browser where you already use the
   test account. It asks for the production OAuth client's id and secret, walks through
   one Google sign-in and prints the refresh token. It needs no change in Google Cloud.
   Allow calendar on Google's consent screen: its scopes (`SCOPE` in
   `scripts/review-token.mjs`) match `GOOGLE_SCOPE`, and a token made before calendar was
   added gives `plan_day` a tasks-only plan. Give the test account a few calendar events
   on the day the reviewer will plan.
2. `pnpm exec wrangler secret put REVIEW_GOOGLE_REFRESH_TOKEN` and paste the token.
3. `... secret put REVIEW_USERNAME`, and `... REVIEW_PASSWORD` with a long random
   password (`openssl rand -base64 24`). These two go in the submission's review details.
4. Check it from a private window: connect from ChatGPT or the MCP Inspector, open
   "App reviewer?", sign in, and ask for the task lists.

The credentials reach only the test account's tasks. When the review is over, delete the
three secrets (`wrangler secret delete`): the form goes, and `decision=review` answers
404. Connections made through it stay until they are disconnected at `/disconnect` with
the test account. The refresh token stops working if the OAuth consent screen goes back
to "Testing" (tokens then last 7 days), if the test account removes KiteTasks' access, or
after six months unused; run step 1 again then.

### Rate limit

A WAF rate-limiting rule on the `kitetasks.com` zone sits in front of the Worker. It is
not part of the deploy: `waf/ratelimit.json` is the copy of record, and
`pnpm waf:apply` writes it with the `cf` CLI. That call replaces every rate-limiting rule
on the zone, the landing site's included, so any other rule belongs in the same file: it
also carries the landing site's `/api/import-budget` limit.

The rule blocks an IP for 10 seconds after 5 requests in 10 seconds to `/register` or
`/authorize`. Those are the two paths anyone can call that write to KV (a client record,
a consent transaction), and a blocked request never invokes the Worker. It also slows
guesses at the reviewer sign-in's password, which is posted to `/authorize`. The window and
the block length are the only ones the zone's Free plan allows, and it allows one rule.

`/token` and `/mcp` are left out on purpose. AI apps call them from their own servers, so
many people share a few IPs, and a per-IP limit would throttle them together. A bad
`/token` request costs a KV read at most. Apps that register dynamically call `/register`
from those shared IPs too: if connecting ever fails with a 429, raise
`requests_per_period`.

After changing the rule, run `pnpm waf:smoke` by hand. It sends a burst at the live
`/authorize`, expects 429s, checks that `/mcp` and the OAuth metadata still answer, and
waits for the block to lift. The IP it runs from is blocked for about 10 seconds.

### Daily budget for Google Tasks requests

Google's daily quota for the Tasks API is per Google Cloud project, so the KiteTasks apps
share it with this server. `src/budget.ts` caps what AI apps can take of it: 8,000 requests
a day for everyone together and 1,500 for one Google account (`TOTAL_CALLS_PER_DAY`,
`ACCOUNT_CALLS_PER_DAY`). Days start at midnight Pacific time, as Google's quota does.
Calendar requests have their own quota and aren't counted.

A tool over a limit answers with an error that says when the limit resets, and sends Google
nothing. The check comes before a tool starts, so the one that reaches a limit finishes and
the count can end slightly over. If the counts can't be read, tools run uncounted.

The counts live in one Durable Object, `TasksUsage` (`src/usage-store.ts`), under a SHA-256
of each address; the first tool call of a new day deletes the days before. KV can't hold them: its free
plan allows 1,000 writes a day, and sign-ins need those. Each refusal logs
`Tasks budget refused a tool` with the limit and both counts.

## Marketplace listings

Listing the server in Grok Bot's marketplace (x.ai's submission form) accepts Cursor's
[Marketplace Publisher Terms](https://cursor.com/marketplace-publisher-terms). Reviewers
test it from `https://kitetasks.com/mcp-testing` (the landing site's testing page, in a
private repo), whose prompts call every tool. While it
is listed, those terms bind every change here:

- **The connector stays free.** A listed connector may not charge users, directly or
  indirectly. Don't put it behind a KiteTasks purchase or subscription while it is
  listed; remove the listing first.
- **Changing the tools.** After adding, renaming or removing a tool, or changing what one
  accepts, ask Cursor to re-index the listing (there's no new submission); `plan_day`,
  deployed 2026-11-27, needed one. Keep changes backward compatible: don't rename or remove a tool without warning. Update the testing
  page's prompts too.
- **Security incidents.** Report any vulnerability, breach or incident to Cursor
  promptly, at legal@cursor.com.

### ChatGPT plugin and directory checks

`plugin/` is the package for OpenAI's Plugin Directory: `plugin.json` (the listing, the
review test cases and release notes), `mcp.json` (the server, signed in through CIMD), two
skills and the icons. `pnpm plugin:pack` builds the ZIP to upload into `dist/`;
`test/plugin-package.test.ts` checks the submission rules, so run `pnpm test` first.

Two directories verify the domain by fetching a token they issued. Both tokens are public,
so they live in `wrangler.jsonc` vars: `OPENAI_APPS_CHALLENGE`, served at
`/.well-known/openai-apps-challenge`, and `MUSE_CHALLENGE`, served at
`/.well-known/muse-challenge/<token>`. Without a value the path answers 404.

### Grok Build plugin

The same `plugin/` folder is a Grok Build plugin: `.grok-plugin/plugin.json` (the
manifest) and `.mcp.json` (the server over plain HTTP; Grok Build signs in through dynamic
client registration at `/register`). It's listed in
[xai-org/plugin-marketplace](https://github.com/xai-org/plugin-marketplace) as an entry in
`.grok-plugin/marketplace.json` that pins a commit of this repo with `path: "plugin"`.
xAI's daily job moves the pin to this repo's HEAD only when the manifest's `version`
changes, so a skill change reaches Grok Build users after you bump `version` in both
manifests (the package test keeps them equal). The catalog's keywords and domains decide
when Grok suggests the plugin; they must stay brand-scoped (`kitetasks …`), never generic
words like "tasks".

### Gemini CLI extension

`gemini-extension.json` at the repo root makes this repo a Gemini CLI extension. It only
connects the hosted server; Gemini CLI signs in through dynamic client registration, like
Grok Build. The [extension gallery](https://geminicli.com/extensions) takes no
submissions: its daily crawler finds public repos with that manifest at the root (through
GitHub code search) and the `gemini-cli-extension` topic, and lists them once a release
is tagged. Keep the manifest's `version` equal to the release tag and to `plugin/plugin.json`
(the package test checks the latter). Gemini CLI checks for updates against the Latest
GitHub release. Check the manifest with `npx @google/gemini-cli extensions validate .`.

### Claude directory

Anthropic's directory takes two submissions at
[claude.ai/directory/manage](https://claude.ai/directory/manage): the server as an *MCP
connector*, then `plugin/` as a *Plugin bundle* (plugin path `plugin`). The connector goes
first: a plugin may only use a server that isn't its own if the directory lists it, and the
two can be paired when one organization submits both. The connector form reads each tool's
`annotations.title`, which `src/mcp.ts` fills from the `title` in `src/tools/catalog.ts`.

The bundle's manifest is `plugin/.claude-plugin/plugin.json`, with the same name and version as
the other two (the package test checks it), and `plugin/README.md` is the listing's
description, so write it for users. Check it with `claude plugin validate plugin --strict`.
The directory follows this repo's default branch and scans each new commit.

### MCP Registry

The server is listed in the official MCP Registry as
`com.kitetasks/google-tasks-calendar`, from `server.json` (published 2026-12-10). The
registry's search matches only the name, never the title or description, so the name
carries the words people search for. It replaced `com.kitetasks/mcp`, published the same
day and marked `deleted`: a published name can't change. The namespace is proven by a TXT record at the
`kitetasks.com` apex (`v=MCPv1; k=ed25519; p=…`, commented in Cloudflare DNS) whose
private key is `~/.config/mcp-registry/kitetasks.pem` on the owner's Mac, outside the
repo. Lose the key and you need a new one plus a new TXT record. To publish a new
version, change `version` (and anything else) in `server.json`, then from this folder run
`brew install mcp-publisher openssl@3` if they're missing, and:

```sh
MCP_PRIVATE_KEY="$(/opt/homebrew/opt/openssl@3/bin/openssl pkey -in ~/.config/mcp-registry/kitetasks.pem -noout -text | sed -n '/priv:/,/pub:/p' | sed '1d;$d' | tr -d ' :\n')" \
  mcp-publisher login dns --domain kitetasks.com
mcp-publisher publish
```

Published versions can't be removed, only superseded. Check with
`curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=kitetasks"`.
