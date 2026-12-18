import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { TasksUsage } from '../src/usage-store';

/** The object over a real SQLite database, through the one storage method it uses. */
function makeStore(db = new DatabaseSync(':memory:')) {
  const sql = {
    exec: (query: string, ...values: (string | number)[]) => {
      const rows = db.prepare(query).all(...values);
      return { one: () => rows[0], toArray: () => rows };
    },
  };
  return { db, store: new TasksUsage({ storage: { sql } } as unknown as DurableObjectState, {}) };
}

describe('TasksUsage', () => {
  it('starts a day at zero', () => {
    expect(makeStore().store.used('2026-12-18', 'a')).toEqual({ account: 0, total: 0 });
  });

  it("adds up each account's calls and everyone's", () => {
    const { store } = makeStore();
    store.add('2026-12-18', 'a', 3);
    store.add('2026-12-18', 'a', 4);
    store.add('2026-12-18', 'b', 10);
    expect(store.used('2026-12-18', 'a')).toEqual({ account: 7, total: 17 });
    expect(store.used('2026-12-18', 'c')).toEqual({ account: 0, total: 17 });
  });

  it('starts again the next day and forgets the days before', () => {
    const { db, store } = makeStore();
    store.add('2026-12-17', 'a', 500);
    expect(store.used('2026-12-18', 'a')).toEqual({ account: 0, total: 0 });
    store.add('2026-12-18', 'b', 1);
    expect(db.prepare('SELECT day, account, calls FROM usage').all().map((row) => ({ ...row }))).toEqual([
      { day: '2026-12-18', account: 'b', calls: 1 },
    ]);
  });

  it('keeps its counts when it is started again', () => {
    const { db, store } = makeStore();
    store.add('2026-12-18', 'a', 5);
    expect(makeStore(db).store.used('2026-12-18', 'a')).toEqual({ account: 5, total: 5 });
  });
});
