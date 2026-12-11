// The page a person sees before being sent to Google, the page for a sign-in that cannot
// go on, and the /disconnect pages. Everything shown about the client came from the client itself, so all of it is
// escaped. The client's own logo (`logoUri`) is never shown: any app can claim any picture.
// The page loads nothing: styles, icons and the kite are inline. It follows the system's
// light or dark mode, in the landing site's colors.
import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const icon = (size: number, paths: string) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

const UNLINK =
  '<path d="m18.84 12.25 1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="m5.17 11.75-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71"/><path d="M8 2v3"/><path d="M2 8h3"/><path d="M16 19v3"/><path d="M19 16h3"/>';

const ICON = {
  verified: icon(16, '<circle cx="12" cy="12" r="10"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'),
  warning: icon(13, '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>'),
  see: icon(18, '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  change: icon(18, '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
  remove: icon(18, '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>'),
  computer: icon(20, '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/>'),
  web: icon(20, '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20"/>'),
  lock: icon(16, '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  error: icon(22, '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>'),
  unlink: icon(22, UNLINK),
  unlinked: icon(18, UNLINK),
  done: icon(22, '<circle cx="12" cy="12" r="10"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'),
};

// The official KiteTasks logo; test/fixtures/kitetasks_logo.svg holds a copy and a test checks they match.
// The white crossbar is the gap between the shapes, as on the landing site's logo.png.
const LOGO_PATHS =
  '<path d="M73.7256 64.0753L2.21917 122.197L172.662 206.602L172.646 206.404L73.7256 64.0753Z" fill="#2463EB"/>' +
  '<path d="M73.7255 64.0759L157.487 14.4597L172.646 206.404L73.7255 64.0759Z" fill="#2B5BC3"/>' +
  '<path d="M70.6482 59.6195L155.268 11.2624L155.266 11.2368L29.3213 0.0751953L70.6482 59.6195Z" fill="#2463EB"/>' +
  '<path d="M70.6476 59.6195L-0.000449117 119L29.3207 0.0751086L70.6476 59.6195Z" fill="#2B5BC3"/>';

const KITE = `<svg width="24" height="29" viewBox="0 0 174 207" aria-hidden="true">${LOGO_PATHS}</svg>`;

const FAVICON = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 174 207">${LOGO_PATHS}</svg>`,
)}`;

const CSS = `
:root{color-scheme:light dark;--bg:hsl(210,45%,99%);--fg:hsl(220,42%,13%);--muted:hsl(218,16%,42%);--card:#fff;--border:hsl(216,28%,90%);--tile:hsl(214,35%,94%);--tile-fg:hsl(218,16%,32%);--icon-bg:hsl(212,88%,94%);--icon:hsl(217,80%,42%);--primary:hsl(217,80%,47%);--on-primary:#fff;--outline:hsl(216,20%,78%);--warn-bg:hsl(13,80%,96%);--warn-border:hsl(13,70%,86%);--warn-fg:hsl(13,70%,30%);--note-bg:hsl(214,35%,96%);--link:hsl(217,80%,40%);--shadow:0 24px 48px -12px hsla(220,42%,13%,.14),0 4px 12px hsla(220,42%,13%,.05)}
@media (prefers-color-scheme:dark){:root{--bg:hsl(222,20%,8%);--fg:hsl(213,28%,93%);--muted:hsl(217,12%,66%);--card:hsl(221,18%,11%);--border:hsl(217,16%,24%);--tile:hsl(221,16%,18%);--tile-fg:hsl(213,28%,85%);--icon-bg:hsl(217,40%,20%);--icon:hsl(215,92%,72%);--primary:hsl(215,92%,64%);--on-primary:hsl(222,20%,8%);--outline:hsl(217,16%,32%);--warn-bg:hsl(13,40%,14%);--warn-border:hsl(13,45%,30%);--warn-fg:hsl(14,88%,78%);--note-bg:hsl(221,16%,15%);--link:hsl(215,92%,72%);--shadow:none}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;padding:56px 16px 40px;display:flex;flex-direction:column;align-items:center;gap:24px;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
a{color:var(--link)}
.brand{display:flex;align-items:center;gap:10px;font-size:18px;font-weight:600;letter-spacing:-.01em}
main{width:100%;max-width:30rem;background:var(--card);border:1px solid var(--border);border-radius:16px;box-shadow:var(--shadow);padding:32px;display:flex;flex-direction:column;gap:24px}
main p{margin:0}
.app{display:flex;align-items:flex-start;gap:12px}
.initial{width:44px;height:44px;flex:none;border-radius:10px;background:var(--tile);color:var(--tile-fg);display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:600}
.app-text{display:flex;flex-direction:column;gap:2px;min-width:0}
.app-name{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-weight:600;overflow-wrap:anywhere}
.sub{display:flex;align-items:center;gap:6px;font-size:14px;color:var(--muted);overflow-wrap:anywhere}
.sub svg{flex:none;color:var(--primary)}
.chip{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;background:var(--warn-bg);color:var(--warn-fg);font-size:13px;font-weight:500}
h1{margin:0;font-size:24px;line-height:1.25;letter-spacing:-.015em;text-wrap:balance;overflow-wrap:anywhere}
.label{display:block;margin-bottom:12px;font:12px/1.4 "SF Mono",ui-monospace,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
li{display:flex;align-items:center;gap:12px}
.icon{width:32px;height:32px;flex:none;border-radius:8px;background:var(--icon-bg);color:var(--icon);display:flex;align-items:center;justify-content:center}
.dest{display:flex;gap:12px;align-items:flex-start;padding:14px 16px;border-radius:12px;background:var(--note-bg);font-size:15px;overflow-wrap:anywhere}
.dest.local{background:var(--warn-bg);border:1px solid var(--warn-border);color:var(--warn-fg)}
.dest svg{flex:none;margin-top:2px}
.dest .host{margin-top:6px;font-size:13px;opacity:.85}
form{display:flex;flex-wrap:wrap;gap:12px;margin:0}
button{flex:1 1 10rem;min-height:48px;border-radius:10px;font:inherit;cursor:pointer}
.allow{border:0;background:var(--primary);color:var(--on-primary);font-weight:600}
.deny{border:1px solid var(--outline);background:transparent;color:var(--fg);font-weight:500}
button:focus-visible,a:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
.note{display:flex;gap:8px;align-items:flex-start;font-size:14px;color:var(--muted)}
.note svg{flex:none;margin-top:3px}
.review{padding-top:16px;border-top:1px solid var(--border);font-size:14px;color:var(--muted)}
.review summary{cursor:pointer}
.review form{flex-direction:column;margin-top:16px}
.review label{display:flex;flex-direction:column;gap:6px}
.review input{min-height:44px;padding:0 12px;border-radius:10px;border:1px solid var(--outline);background:transparent;color:var(--fg);font:inherit}
.review input:focus-visible,.review summary:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
.review button{flex:none}
.badge{width:44px;height:44px;border-radius:12px;background:var(--warn-bg);color:var(--warn-fg);display:flex;align-items:center;justify-content:center}
.badge.ok{background:var(--icon-bg);color:var(--icon)}
.actions{display:flex;flex-wrap:wrap;gap:12px}
.actions a{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:10px;border:1px solid var(--outline);color:var(--fg);text-decoration:none;font-weight:500}
.detail{padding-top:16px;border-top:1px solid var(--border);font-size:13px;color:var(--muted);overflow-wrap:anywhere}
.detail code{font-family:"SF Mono",ui-monospace,Menlo,monospace}
footer{display:flex;flex-direction:column;align-items:center;gap:10px;font-size:13px;color:var(--muted);text-align:center}
.legal{display:flex;flex-wrap:wrap;justify-content:center;gap:8px 20px}
.apps{color:var(--muted);text-decoration:none}
.apps:hover{color:var(--link);text-decoration:underline}
@media (max-width:480px){body{padding-top:32px}main{padding:24px}}
`;

const page = (title: string, main: string, footerNote = '') => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<link rel="icon" href="${FAVICON}">
<style>${CSS}</style>
</head>
<body>
<div class="brand">${KITE}KiteTasks</div>
<main>
${main}
</main>
<footer>
<a class="apps" href="https://kitetasks.com/?utm_source=mcp&amp;utm_medium=sign-in-page">KiteTasks for Mac, iPhone (beta) and Chrome →</a>
<div class="legal"><a href="https://kitetasks.com/privacy">Privacy</a><a href="https://kitetasks.com/terms">Terms</a>${footerNote}</div>
</footer>
</body>
</html>`;

/** The client's first character, upper-cased, for its tile. */
const initialOf = (name: string) => Array.from(name.trim())[0]?.toLocaleUpperCase('en') ?? '?';

/**
 * `reviewerSignIn` adds the form a marketplace's reviewers use to connect the test account
 * (src/auth/review.ts). It stays folded, so a person signing in with Google reads one line.
 */
export function consentPage(details: ConsentDescription, handle: string, reviewerSignIn = false): string {
  const reviewer = reviewerSignIn
    ? `
<details class="review">
<summary>App reviewer? Sign in to the demo account</summary>
<form method="post">
<input type="hidden" name="handle" value="${escapeHtml(handle)}">
<label>Username<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
<label>Password<input type="password" name="password" autocomplete="current-password" required></label>
<button class="deny" name="decision" value="review">Connect the demo account</button>
</form>
</details>`
    : '';
  const name = escapeHtml(details.clientName);
  const host = escapeHtml(details.redirectHost);
  const identity = details.clientDomain
    ? `<span class="app-name">${name}</span>
<span class="sub">${ICON.verified}<span>Published by <strong>${escapeHtml(details.clientDomain)}</strong></span></span>`
    : `<span class="app-name">${name}<span class="chip">${ICON.warning}Name not verified</span></span>
<span class="sub">This app named itself, so KiteTasks can't confirm who made it.</span>`;
  // Any program on the computer can listen on a loopback address, whatever name it claims,
  // so the only real check is the person's own memory: did they just connect from that app?
  // The host stays, small, for anyone who wants to see it.
  const destination = details.redirectIsLoopback
    ? `<div class="dest local">${ICON.computer}<div>
<p>Allow only if you just connected KiteTasks from <strong>${name}</strong> on this computer. If you didn't start this, choose Deny.</p>
<p class="host">Access goes to a program running on this computer (${host}).</p>
</div></div>`
    : `<p class="dest">${ICON.web}<span>Access goes to <strong>${host}</strong></span></p>`;
  return page(
    `Allow ${name}? · KiteTasks`,
    `<div class="app">
<div class="initial" aria-hidden="true">${escapeHtml(initialOf(details.clientName))}</div>
<div class="app-text">
${identity}
</div>
</div>
<h1>Allow ${name} to use your Google Tasks?</h1>
<div>
<span class="label">Through KiteTasks it can</span>
<ul>
<li><span class="icon">${ICON.see}</span>See your task lists and tasks</li>
<li><span class="icon">${ICON.change}</span>Create and change tasks and lists</li>
<li><span class="icon">${ICON.remove}</span>Complete, move and delete tasks</li>
<li><span class="icon">${ICON.see}</span>See your Google Calendar events, to plan your day</li>
</ul>
</div>
${destination}
<form method="post">
<input type="hidden" name="handle" value="${escapeHtml(handle)}">
<button class="allow" name="decision" value="approve">Allow</button>
<button class="deny" name="decision" value="deny">Deny</button>
</form>
<p class="note">${ICON.lock}<span>Next, Google asks you to choose an account. KiteTasks never sees your Google password.</span></p>${reviewer}`,
    '<a href="/disconnect">Disconnect anytime</a>',
  );
}

/** `detail` is the technical reason, shown small under the explanation for anyone asking for help. */
export function errorPage(message: string, detail?: string): string {
  const technical = detail ? `\n<p class="detail">Technical detail: <code>${escapeHtml(detail)}</code></p>` : '';
  return page(
    "This sign-in can't continue · KiteTasks",
    `<div class="badge" aria-hidden="true">${ICON.error}</div>
<h1>This sign-in can't continue</h1>
<p>${escapeHtml(message)}</p>
<p>Go back to the app you were connecting, like ChatGPT or Claude, and connect KiteTasks again.</p>
<div class="actions"><a href="https://kitetasks.com/support">Get help</a></div>${technical}`,
  );
}

export function disconnectPage(): string {
  return page(
    'Disconnect AI apps · KiteTasks',
    `<div class="badge ok" aria-hidden="true">${ICON.unlink}</div>
<h1>Disconnect AI apps from KiteTasks</h1>
<p>This removes every AI app, like ChatGPT or Claude, that you connected to KiteTasks with the Google account you choose next. KiteTasks deletes the Google sign-in it kept for them, and they can no longer reach your tasks.</p>
<p>Your tasks and lists stay as they are, and KiteTasks on your Mac, iPhone and Chrome stays signed in.</p>
<form method="post">
<button class="allow">Continue with Google</button>
</form>
<p class="note">${ICON.lock}<span>Google asks you to choose an account, to show it's yours. KiteTasks asks only for your email address.</span></p>
<p class="detail">To remove KiteTasks from your Google account everywhere, its apps included, use <a href="https://myaccount.google.com/connections">your Google Account</a>.</p>`,
  );
}

/** `apps` are the names of the apps removed, as their connections recorded them. */
export function disconnectedPage(email: string, apps: string[]): string {
  const account = `<strong>${escapeHtml(email)}</strong>`;
  if (apps.length === 0) {
    return page(
      'Nothing to disconnect · KiteTasks',
      `<div class="badge ok" aria-hidden="true">${ICON.done}</div>
<h1>Nothing to disconnect</h1>
<p>No AI app is connected to KiteTasks with ${account}.</p>
<p>If you connected with another Google account, start again and choose that one.</p>
<div class="actions"><a href="/disconnect">Start again</a></div>`,
    );
  }
  const items = apps.map((app) => `<li><span class="icon">${ICON.unlinked}</span>${escapeHtml(app)}</li>`).join('\n');
  return page(
    'Disconnected · KiteTasks',
    `<div class="badge ok" aria-hidden="true">${ICON.done}</div>
<h1>Disconnected</h1>
<p>These AI apps can no longer use KiteTasks with ${account}, and KiteTasks deleted the Google sign-in it kept for them:</p>
<ul>
${items}
</ul>
<p>Your tasks and lists didn't change. To use KiteTasks in one of these apps again, connect it from that app.</p>`,
  );
}

export function disconnectErrorPage(message: string): string {
  return page(
    'Nothing was disconnected · KiteTasks',
    `<div class="badge" aria-hidden="true">${ICON.error}</div>
<h1>Nothing was disconnected</h1>
<p>${escapeHtml(message)}</p>
<div class="actions"><a href="/disconnect">Start again</a><a href="https://kitetasks.com/support">Get help</a></div>`,
  );
}
