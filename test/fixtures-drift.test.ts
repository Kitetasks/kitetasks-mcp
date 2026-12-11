import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURE_DIR, fixtureCases } from './fixtures';

const appRepo = process.env.KITETASKS_APP_REPO ?? join(homedir(), 'Projects/KiteTasks');
const source = join(appRepo, 'Packages/KiteTasksCore/Tests/KiteTasksCoreTests/Fixtures/notes-extension');
const present = existsSync(source);

const names = (dir: string) => readdirSync(dir).filter((name) => !name.startsWith('.')).sort();

describe('fixture copy', () => {
  it('holds eight cases', () => {
    expect(fixtureCases()).toHaveLength(8);
  });
});

describe.skipIf(!present)(
  present ? 'fixtures drift' : `fixtures drift (skipped: no app repo at ${appRepo})`,
  () => {
    it('has the same file names as the app repo', () => {
      expect(names(FIXTURE_DIR)).toEqual(names(source));
    });

    it('has the same bytes as the app repo', () => {
      for (const name of names(source)) {
        // latin1 maps each byte to one character, so equal strings mean equal bytes.
        const ours = readFileSync(join(FIXTURE_DIR, name), 'latin1');
        const theirs = readFileSync(join(source, name), 'latin1');
        expect(ours === theirs, `${name} differs from the app repo's copy`).toBe(true);
      }
    });
  },
);
