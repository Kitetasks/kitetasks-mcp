// The OpenAI Plugin Directory package in plugin/. Each check is a submission rule from
// developers.openai.com/plugins/deploy/submission and /plugin-guidelines (read 2026-11-10),
// so a broken package fails here rather than in the dashboard, weeks into a review.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOLS_BY_NAME } from '../src/tools/catalog';

const ROOT = join(import.meta.dirname, '../plugin');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const json = (path: string) => JSON.parse(read(path)) as Record<string, any>;

const manifest = json('plugin.json');
const openai = manifest.extensions?.['com.openai'] ?? {};
const listing = openai.interface ?? {};
const review = openai.review ?? {};

/** Every string in a JSON value, for scanning listing text. */
const strings = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];

/** Every key in a JSON value, at any depth. */
const keys = (value: unknown): string[] =>
  value && typeof value === 'object'
    ? Object.entries(value).flatMap(([key, child]) => [key, ...keys(child)])
    : [];

/** Width and height of a PNG, from its IHDR chunk. */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(join(ROOT, path));
  expect(bytes.subarray(1, 4).toString('latin1'), `${path} is a PNG`).toBe('PNG');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** WCAG contrast ratio between two #RRGGBB colors. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe('plugin.json', () => {
  it('is an Agent Plugins manifest with a stable, submittable name and a semantic version', () => {
    expect(manifest.$schema).toBe('https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
    expect(manifest.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(manifest.name.length).toBeLessThanOrEqual(64);
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.author?.name.length).toBeLessThanOrEqual(120);
  });

  it('keeps the listing within the directory limits', () => {
    expect(listing.displayName.length).toBeGreaterThan(0);
    expect(listing.displayName.length).toBeLessThanOrEqual(30);
    expect(listing.shortDescription.length).toBeGreaterThan(0);
    expect(listing.shortDescription.length).toBeLessThanOrEqual(30);
    expect(listing.longDescription.length).toBeGreaterThan(0);
    expect(listing.longDescription.length).toBeLessThanOrEqual(4000);
    expect(listing.developerName.length).toBeLessThanOrEqual(80);
    expect(listing.category).toBe('Productivity');
    expect(listing.capabilities.length).toBeLessThanOrEqual(20);
    for (const capability of listing.capabilities) expect(capability.length).toBeLessThanOrEqual(120);
  });

  it('gives up to three distinct starter prompts without @mentions', () => {
    const prompts: string[] = listing.defaultPrompt;
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts.length).toBeLessThanOrEqual(3);
    expect(new Set(prompts).size).toBe(prompts.length);
    for (const prompt of prompts) {
      expect(prompt.length).toBeLessThanOrEqual(128);
      expect(prompt).not.toContain('@');
    }
  });

  it('links the four kitetasks.com pages that name the publisher, over HTTPS', () => {
    expect(listing.websiteURL).toBe('https://kitetasks.com');
    expect(listing.supportURL).toBe('https://kitetasks.com/support');
    expect(listing.privacyPolicyURL).toBe('https://kitetasks.com/privacy');
    expect(listing.termsOfServiceURL).toBe('https://kitetasks.com/terms');
  });

  it('never advertises price, trials or comparisons in the listing', () => {
    const text = strings(listing).join(' ').toLowerCase();
    for (const word of ['free', 'trial', 'price', 'discount', 'subscription', 'best', 'better than', 'official']) {
      expect(text, word).not.toContain(word);
    }
  });

  it('uses brand colors that contrast at least 2:1 with the light and dark backgrounds', () => {
    expect(listing.brandColor).toMatch(/^#[0-9A-F]{6}$/);
    expect(listing.brandColorDark).toMatch(/^#[0-9A-F]{6}$/);
    expect(contrast(listing.brandColor, '#FFFFFF')).toBeGreaterThanOrEqual(2);
    expect(contrast(listing.brandColorDark, '#212121')).toBeGreaterThanOrEqual(2);
  });

  it('ships square icons of at least 48 px for every icon it names', () => {
    for (const field of ['logo', 'composerIcon']) {
      const path: string = listing[field];
      expect(path, field).toMatch(/^\.\/assets\/.+\.png$/);
      const { width, height } = pngSize(path);
      expect(width, path).toBe(height);
      expect(width, path).toBeGreaterThanOrEqual(48);
      expect(width, path).toBeLessThanOrEqual(4096);
    }
  });

  it('carries exactly five positive and three negative review cases', () => {
    expect(review.test_cases.positive).toHaveLength(5);
    expect(review.test_cases.negative).toHaveLength(3);
    for (const testCase of [...review.test_cases.positive, ...review.test_cases.negative]) {
      expect(testCase.description.length).toBeGreaterThan(0);
      expect(testCase.prompt.length).toBeGreaterThan(0);
    }
  });

  it('names only tools the server has in each positive case, and says what should happen', () => {
    for (const testCase of review.test_cases.positive) {
      expect(testCase.expected_behavior.length, testCase.prompt).toBeGreaterThan(0);
      const tools = (testCase.tools_triggered as string).split(',').map((name) => name.trim());
      for (const name of tools) expect(TOOLS_BY_NAME.has(name), `${name} in "${testCase.prompt}"`).toBe(true);
    }
  });

  it('declares no commerce and holds no credentials or reviewer instructions', () => {
    expect(review.commerce).toBe(false);
    const all = [...keys(manifest), ...keys(json('mcp.json'))];
    for (const forbidden of ['clientSecret', 'test_credentials', 'reviewer_instructions', 'apps', 'hooks']) {
      expect(all, forbidden).not.toContain(forbidden);
    }
  });
});

describe('mcp.json', () => {
  const servers = Object.values(json('mcp.json').mcpServers) as Record<string, any>[];

  it('declares one streamable-HTTP server at the production endpoint, without headers', () => {
    expect(json('mcp.json').$schema).toBe('https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
    expect(servers).toHaveLength(1);
    const production = /"MCP_RESOURCE_URL":\s*"([^"]+)"/.exec(readFileSync(join(ROOT, '../wrangler.jsonc'), 'utf8'))?.[1];
    expect(servers[0]!.type).toBe('streamable-http');
    expect(servers[0]!.url).toBe(production);
    expect(servers[0]!.headers).toBeUndefined();
  });

  it('signs in with OAuth, preferring a metadata document over registration', () => {
    expect(servers[0]!.extensions['com.openai'].auth).toEqual({ type: 'oauth', client: { mode: 'cimd' } });
  });
});

describe('skills', () => {
  const skills = readdirSync(join(ROOT, 'skills'));

  it.each(skills)('%s has a SKILL.md whose name matches its folder and a description', (skill) => {
    const path = join('skills', skill, 'SKILL.md');
    expect(existsSync(join(ROOT, path))).toBe(true);
    const front = /^---\n([\s\S]*?)\n---\n/.exec(read(path))?.[1] ?? '';
    expect(/^name: (.+)$/m.exec(front)?.[1]).toBe(skill);
    expect(/^description: (.+)$/m.exec(front)?.[1]?.length).toBeGreaterThan(20);
  });

  it.each(skills)('%s uses only tools the server has', (skill) => {
    for (const [, name] of read(join('skills', skill, 'SKILL.md')).matchAll(/`([a-z_]+)`/g)) {
      expect(TOOLS_BY_NAME.has(name!), `${name} in ${skill}`).toBe(true);
    }
  });
});

// Grok Build reads the same folder through .grok-plugin/plugin.json and .mcp.json, from the
// xai-org/plugin-marketplace catalog entry (a pinned commit of this repo, path "plugin").
// xAI's daily job moves the pin only when this version changes, so bump it with plugin.json.
describe('Grok Build plugin', () => {
  const grok = json('.grok-plugin/plugin.json');
  const mcp = json('.mcp.json');

  it('matches plugin.json on name and version', () => {
    expect(grok.name).toBe(manifest.name);
    expect(grok.version).toBe(manifest.version);
  });

  it('connects the same hosted server as mcp.json', () => {
    expect(Object.keys(mcp.mcpServers)).toEqual(['kitetasks']);
    expect(mcp.mcpServers.kitetasks).toEqual({ type: 'http', url: json('mcp.json').mcpServers.kitetasks.url });
  });

  it('keeps keywords brand-scoped, as the catalog requires', () => {
    for (const keyword of grok.keywords) expect(keyword).toMatch(/^kitetasks\b/);
  });
});

// Claude reads .claude-plugin/plugin.json and the same .mcp.json, from Anthropic's directory
// (claude.ai/directory/manage). The README is the listing's description there.
describe('Claude plugin', () => {
  const claude = json('.claude-plugin/plugin.json');

  it('matches plugin.json on name and version', () => {
    expect(claude.name).toBe(manifest.name);
    expect(claude.version).toBe(manifest.version);
  });

  it('has what the directory lists: an icon in the package, a licence and https links', () => {
    expect(existsSync(join(ROOT, claude.icon))).toBe(true);
    expect(claude.license).toBe('MIT');
    for (const key of ['homepage', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl', 'termsOfServiceUrl']) {
      expect(claude[key], key).toMatch(/^https:\/\/kitetasks\.com\//);
    }
  });
});

// Gemini CLI installs this whole repo as an extension from gemini-extension.json at the root
// (geminicli.com/extensions lists it from there). Its version tracks the release tag.
describe('Gemini CLI extension', () => {
  const gemini = JSON.parse(readFileSync(join(ROOT, '../gemini-extension.json'), 'utf8')) as Record<string, any>;

  it('matches plugin.json on name and version', () => {
    expect(gemini.name).toBe(manifest.name);
    expect(gemini.version).toBe(manifest.version);
  });

  it('connects the same hosted server, in the non-deprecated http form', () => {
    expect(Object.keys(gemini.mcpServers)).toEqual(['kitetasks']);
    expect(gemini.mcpServers.kitetasks).toEqual({ type: 'http', url: json('mcp.json').mcpServers.kitetasks.url });
  });
});
