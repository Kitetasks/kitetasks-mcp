import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';
import { describe, expect, it } from 'vitest';
import {
  consentPage,
  disconnectedPage,
  disconnectErrorPage,
  disconnectPage,
  errorPage,
  escapeHtml,
} from '../src/auth/consent-page';

const details: ConsentDescription = {
  clientId: 'c1',
  clientName: 'ChatGPT',
  redirectUri: 'https://chatgpt.com/connector/oauth/callback',
  redirectHost: 'chatgpt.com',
  redirectIsLoopback: false,
  scope: [],
};

describe('escapeHtml', () => {
  it('escapes the five characters that matter', () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
      '&#60;a href=&#34;x&#34; title=&#39;y&#39;&#62;&#38;&#60;/a&#62;',
    );
  });
});

describe('consentPage', () => {
  it('names the client, what it may do, and where access goes', () => {
    const html = consentPage(details, 'h1');
    expect(html).toContain('Allow ChatGPT to use your Google Tasks?');
    expect(html).toContain('See your task lists and tasks');
    expect(html).toContain('Create and change tasks and lists');
    expect(html).toContain('Complete, move and delete tasks');
    expect(html).toContain('See your Google Calendar events, to plan your day');
    expect(html).toContain('Access goes to <strong>chatgpt.com</strong>');
  });

  it('carries the handle and both decisions in a POST form', () => {
    const html = consentPage(details, 'h1');
    expect(html).toContain('<form method="post">');
    expect(html).toContain('<input type="hidden" name="handle" value="h1">');
    expect(html).toContain('name="decision" value="approve"');
    expect(html).toContain('name="decision" value="deny"');
  });

  it('escapes everything the client supplied, its initial included', () => {
    const html = consentPage(
      { ...details, clientName: '<x>alert(1)</x>', clientDomain: '<i>d', redirectHost: '<u>h' },
      'h"1',
    );
    expect(html).not.toContain('<x');
    expect(html).not.toContain('<i>');
    expect(html).not.toContain('<u>');
    expect(html).toContain('&#60;x&#62;alert(1)&#60;/x&#62;');
    expect(html).toContain('<div class="initial" aria-hidden="true">&#60;</div>');
    expect(html).toContain('<strong>&#60;i&#62;d</strong>');
    expect(html).toContain('<strong>&#60;u&#62;h</strong>');
    expect(html).toContain('value="h&#34;1"');
  });

  it('gives the reviewer sign-in its own form, with the same escaped handle', () => {
    expect(consentPage(details, 'h"1').match(/name="handle" value="h&#34;1"/g)).toHaveLength(1);
    const html = consentPage(details, 'h"1', true);
    expect(html.match(/<form method="post">/g)).toHaveLength(2);
    expect(html.match(/name="handle" value="h&#34;1"/g)).toHaveLength(2);
  });

  it("shows the first letter of the client's name, never its logo", () => {
    const html = consentPage({ ...details, clientName: 'claude', logoUri: 'https://evil.example/logo.png' }, 'h');
    expect(html).toContain('<div class="initial" aria-hidden="true">C</div>');
    expect(html).not.toContain('evil.example');
  });

  it('says whether the name is verified', () => {
    const unverified = consentPage(details, 'h');
    expect(unverified).toContain('Name not verified');
    expect(unverified).not.toContain('Published by');
    const verified = consentPage({ ...details, clientDomain: 'openai.com' }, 'h');
    expect(verified).toContain('Published by <strong>openai.com</strong>');
    expect(verified).not.toContain('Name not verified');
  });

  it('warns only when access goes to an app on this computer', () => {
    expect(consentPage(details, 'h')).not.toContain('on this computer');
    const local = consentPage(
      { ...details, clientName: 'Claude Code', redirectHost: 'localhost', redirectIsLoopback: true },
      'h',
    );
    expect(local).toContain(
      "Allow only if you just connected KiteTasks from <strong>Claude Code</strong> on this computer. If you didn't start this, choose Deny.",
    );
    expect(local).toContain('Access goes to a program running on this computer (localhost).');
    expect(local).not.toContain('Access goes to <strong>');
  });

  it('escapes the name and host in the warning too', () => {
    const local = consentPage({ ...details, clientName: '<x>', redirectHost: '<u>h', redirectIsLoopback: true }, 'h');
    expect(local).not.toContain('<x');
    expect(local).not.toContain('<u>');
    expect(local).toContain('from <strong>&#60;x&#62;</strong> on this computer');
    expect(local).toContain('(&#60;u&#62;h).');
  });

  it('draws the official KiteTasks logo', () => {
    const official = readFileSync(join(import.meta.dirname, 'fixtures/kitetasks_logo.svg'), 'utf8');
    const paths = [...official.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);
    expect(paths).toHaveLength(4);
    for (const html of [consentPage(details, 'h'), errorPage('m')]) {
      for (const path of paths) expect(html).toContain(`d="${path}"`);
    }
  });

  it('offers a way to disconnect later', () => {
    expect(consentPage(details, 'h')).toContain('<a href="/disconnect">Disconnect anytime</a>');
  });

  it('links the privacy policy, the terms and, once, the KiteTasks apps', () => {
    for (const html of [consentPage(details, 'h'), errorPage('m')]) {
      expect(html).toContain('href="https://kitetasks.com/privacy"');
      expect(html).toContain('href="https://kitetasks.com/terms"');
      expect(html).toContain(
        '<a class="apps" href="https://kitetasks.com/?utm_source=mcp&amp;utm_medium=sign-in-page">KiteTasks for Mac, iPhone (beta) and Chrome →</a>',
      );
      expect(html.match(/href="https:\/\/kitetasks\.com\/?[?"]/g)).toHaveLength(1);
    }
  });
});

describe('errorPage', () => {
  it('escapes its message and says how to start again', () => {
    const html = errorPage('<b>no</b>');
    expect(html).toContain('&#60;b&#62;no&#60;/b&#62;');
    expect(html).toContain('connect KiteTasks again');
  });

  it('shows a technical detail, escaped, only when there is one', () => {
    expect(errorPage('m')).not.toContain('Technical detail');
    expect(errorPage('m', '<b>d</b>')).toContain('Technical detail: <code>&#60;b&#62;d&#60;/b&#62;</code>');
  });
});

describe('disconnectPage', () => {
  const html = disconnectPage();

  it('says what goes and what stays, then sends the person to Google', () => {
    expect(html).toContain('<h1>Disconnect AI apps from KiteTasks</h1>');
    expect(html).toContain('Your tasks and lists stay as they are');
    expect(html).toContain('<form method="post">');
    expect(html).toContain('>Continue with Google</button>');
  });

  it('points to Google for removing KiteTasks everywhere', () => {
    expect(html).toContain('href="https://myaccount.google.com/connections"');
  });
});

describe('disconnectedPage', () => {
  it('names the account and each app it removed, escaped', () => {
    const html = disconnectedPage('<e>@x.com', ['ChatGPT', '<b>evil</b>']);
    expect(html).toContain('<strong>&#60;e&#62;@x.com</strong>');
    expect(html).toContain('ChatGPT</li>');
    expect(html).toContain('&#60;b&#62;evil&#60;/b&#62;</li>');
    expect(html).not.toContain('<b>');
  });

  it('says when there was nothing to remove, and how to try another account', () => {
    const html = disconnectedPage('a@x.com', []);
    expect(html).toContain('<h1>Nothing to disconnect</h1>');
    expect(html).toContain('href="/disconnect"');
  });
});

describe('disconnectErrorPage', () => {
  it('says nothing was disconnected and offers to start again', () => {
    const html = disconnectErrorPage('<b>why</b>');
    expect(html).toContain('<h1>Nothing was disconnected</h1>');
    expect(html).toContain('&#60;b&#62;why&#60;/b&#62;');
    expect(html).toContain('<a href="/disconnect">Start again</a>');
  });
});
