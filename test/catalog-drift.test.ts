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
    const swift = present ? readFileSync(source, 'utf8') : '';

    // Names and properties only: the descriptions differ on purpose (see catalog.ts).
    const ported = TOOLS.filter((tool) => !HOSTED_ONLY.has(tool.name));

    it.each(ported.map((tool) => [tool.name, tool] as const))('%s matches MCPToolCatalog.swift', (_name, tool) => {
      expect(swift.includes(`= "${tool.name}"`), `name ${tool.name}`).toBe(true);
      for (const key of Object.keys(tool.inputSchema.properties)) {
        expect(swift.includes(`"${key}"`), `${tool.name}.${key}`).toBe(true);
      }
    });
  },
);
