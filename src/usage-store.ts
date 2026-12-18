// How many Google Tasks requests each account sent today. One object holds everyone's, since
// the total has to be one number; src/budget.ts decides what the counts mean.
import { DurableObject } from 'cloudflare:workers';
import type { Usage } from './budget';

export class TasksUsage extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as Cloudflare.Env);
    this.ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS usage (day TEXT, account TEXT, calls INTEGER NOT NULL, PRIMARY KEY (day, account)) WITHOUT ROWID',
    );
  }

  used(day: string, account: string): Usage {
    return this.ctx.storage.sql
      .exec<Usage & Record<string, SqlStorageValue>>(
        'SELECT COALESCE(SUM(calls), 0) AS total, COALESCE(SUM(CASE WHEN account = ? THEN calls END), 0) AS account FROM usage WHERE day = ?',
        account,
        day,
      )
      .one();
  }

  /** Also drops the days before: nothing reads them. */
  add(day: string, account: string, calls: number): void {
    this.ctx.storage.sql.exec('DELETE FROM usage WHERE day < ?', day);
    this.ctx.storage.sql.exec(
      'INSERT INTO usage (day, account, calls) VALUES (?, ?, ?) ON CONFLICT (day, account) DO UPDATE SET calls = calls + excluded.calls',
      day,
      account,
      calls,
    );
  }
}
