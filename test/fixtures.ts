import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const FIXTURE_DIR = resolve(import.meta.dirname, 'fixtures/notes-extension');

/** Case names, from the `.in.txt` files. */
export function fixtureCases(): string[] {
  return readdirSync(FIXTURE_DIR)
    .filter((name) => name.endsWith('.in.txt'))
    .map((name) => name.slice(0, -'.in.txt'.length))
    .sort();
}

export function readFixture(name: string, ext: 'in.txt' | 'parsed.json' | 'encoded.txt'): string {
  return readFileSync(join(FIXTURE_DIR, `${name}.${ext}`), 'utf8');
}
