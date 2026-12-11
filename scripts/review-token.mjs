#!/usr/bin/env node
// Gets the Google refresh token the reviewer sign-in needs (src/auth/review.ts), for the
// secret REVIEW_GOOGLE_REFRESH_TOKEN. Run it on your own computer, in the browser where
// you normally use the test account: Google blocks that account's sign-in elsewhere.
//
//   node scripts/review-token.mjs                 production (https://mcp.kitetasks.com)
//   node scripts/review-token.mjs <origin>        another Worker, e.g. http://localhost:8788
//   node scripts/review-token.mjs --url <id> [origin]   print the sign-in URL and stop (the test)
//
// It needs the OAuth client's id and secret (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or
// it asks). It uses the Worker's own /callback as the redirect, so the client in Google
// Cloud needs no change: the Worker doesn't know this sign-in's state, answers "This
// sign-in can't continue" without using Google's code, and the code is still in the
// address bar for this script to exchange.
//
// Only the refresh token goes to stdout; everything else goes to stderr.
import { createInterface } from 'node:readline/promises';

const PRODUCTION = 'https://mcp.kitetasks.com';
// The Worker's own, in src/auth/google-oauth.ts. A test holds the two together.
const SCOPE = 'https://www.googleapis.com/auth/tasks https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly openid email';
const STATE = 'review-token';

const redirectUri = (origin) => new URL('/callback', origin).href;

function signInUrl(clientId, origin) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri(origin));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', SCOPE);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', STATE);
  return url.href;
}

const fail = (message) => {
  console.error(`\n${message}`);
  process.exit(1);
};

const args = process.argv.slice(2);
if (args[0] === '--url') {
  if (!args[1]) fail('Usage: review-token.mjs --url <client id> [origin]');
  console.log(signInUrl(args[1], args[2] ?? PRODUCTION));
  process.exit(0);
}

const origin = args[0] ?? PRODUCTION;
const terminal = createInterface({ input: process.stdin, output: process.stderr });
const ask = async (question) => (await terminal.question(question)).trim();

const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || (await ask('OAuth client id: '));
const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || (await ask('OAuth client secret: '));
if (!clientId || !clientSecret) fail('The client id and secret are both needed.');

console.error(`
1. Open this address and sign in as the TEST account, then allow access:

${signInUrl(clientId, origin)}

2. The page that follows says "This sign-in can't continue". That is expected.
3. Copy the whole address from the address bar and paste it here.
`);
const pasted = await ask('Address: ');
terminal.close();

let landed;
try {
  landed = new URL(pasted);
} catch {
  fail("That isn't an address. Paste the whole thing, starting with http.");
}
if (landed.origin + landed.pathname !== redirectUri(origin)) fail(`The address should start with ${redirectUri(origin)}.`);
if (landed.searchParams.get('error')) fail(`Google refused: ${landed.searchParams.get('error')}.`);
const code = landed.searchParams.get('code');
if (!code) fail('That address carries no code. Start again from step 1.');

const response = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(origin),
    client_id: clientId,
    client_secret: clientSecret,
  }),
});
const body = await response.json().catch(() => ({}));
if (!response.ok) {
  fail(`Google refused the code: ${body.error ?? response.status}${body.error_description ? ` (${body.error_description})` : ''}. A code works once, for a few minutes: start again from step 1.`);
}
if (typeof body.refresh_token !== 'string') fail('Google sent no refresh token. Start again from step 1.');

let email = 'an account this script could not read';
try {
  email = JSON.parse(Buffer.from(String(body.id_token).split('.')[1] ?? '', 'base64url').toString()).email ?? email;
} catch {
  // The token is still good; only the name of its account is missing.
}
console.error(`\nRefresh token for ${email}. Check that this is the test account, then store it:\n`);
console.error('  pnpm exec wrangler secret put REVIEW_GOOGLE_REFRESH_TOKEN\n');
console.log(body.refresh_token);
