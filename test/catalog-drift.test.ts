import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HOSTED_ONLY, TOOLS } from '../src/tools/catalog';

const appRepo = process.env.KITETASKS_APP_REPO ?? join(homedir(), 'Projects/KiteTasks');
const source = join(appRepo, 'Packages/KiteTasksCore/Sources/KiteTasksMCP/MCPToolCatalog.swift');
const present = existsSync(source);

describe.skipIf(!present)(
  present ? 'catalog drift' : `catalog drift (skipped: no app repo at ${appRepo})`,
  () => {
    // Join Swift's `"a " + "b"` string concatenations, then unescape its quotes.
    const swift = present ? readFileSync(source, 'utf8').replace(/"\s*\+\s*"/g, '').replaceAll('\\"', '"') : '';

    // A hosted-only tool has no Swift text to match.
    const ported = TOOLS.filter((tool) => !HOSTED_ONLY.has(tool.name));

    it.each(ported.map((tool) => [tool.name, tool] as const))('%s matches MCPToolCatalog.swift', (_name, tool) => {
      expect(swift.includes(`= "${tool.name}"`), `name ${tool.name}`).toBe(true);
      expect(swift.includes(`"${tool.description}"`), `description of ${tool.name}`).toBe(true);
      for (const [key, property] of Object.entries(tool.inputSchema.properties)) {
        expect(swift.includes(`"${property.description}"`), `description of ${tool.name}.${key}`).toBe(true);
      }
    });
  },
);
