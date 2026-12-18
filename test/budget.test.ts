import { describe, expect, it, vi } from 'vitest';
import { ACCOUNT_CALLS_PER_DAY, countingFetch, makeBudget, TOTAL_CALLS_PER_DAY, type UsageStore } from '../src/budget';

/** 2026-12-18 07:30 UTC: still the 17th in Pacific time. */
const NOW = new Date('2026-12-18T07:30:00Z');

function storeHolding(account: number, total: number) {
  const added: { day: string; account: string; calls: number }[] = [];
  const asked: { day: string; account: string }[] = [];
  const store: UsageStore = {
    used: async (day, key) => {
      asked.push({ day, account: key });
      return { account, total };
    },
    add: async (day, key, calls) => {
      added.push({ day, account: key, calls });
    },
  };
  return { budget: makeBudget(() => store), added, asked };
}

describe('the daily budget for Google Tasks calls', () => {
  it('is 8,000 calls for everyone and 1,500 for one account', () => {
    expect(TOTAL_CALLS_PER_DAY).toBe(8000);
    expect(ACCOUNT_CALLS_PER_DAY).toBe(1500);
  });

  it('lets a tool run while both counts are under their limits', async () => {
    expect(await storeHolding(1499, 7999).budget.refusal('me@example.com', NOW)).toBeUndefined();
  });

  it('refuses an account that has used its calls, and says when they come back', async () => {
    expect(await storeHolding(1500, 1500).budget.refusal('me@example.com', NOW)).toBe(
      'This Google account has used its daily limit of 1500 Google Tasks requests from AI apps through KiteTasks. ' +
        'Nothing was read or changed. The limit resets at 2026-12-18T08:00:00Z (midnight Pacific time).',
    );
  });

  it('refuses everyone once the total is used', async () => {
    expect(await storeHolding(0, 8000).budget.refusal('me@example.com', NOW)).toBe(
      'KiteTasks has used its daily limit of Google Tasks requests from AI apps, shared by everyone who connects one. ' +
        'Nothing was read or changed. The limit resets at 2026-12-18T08:00:00Z (midnight Pacific time).',
    );
  });

  it('names the reset in daylight saving time, an hour earlier in UTC', async () => {
    const refusal = await storeHolding(1500, 1500).budget.refusal('me@example.com', new Date('2026-07-01T12:00:00Z'));
    expect(refusal).toContain('2026-07-02T07:00:00Z');
  });

  it("counts by Pacific day, as Google's quota does", async () => {
    const { budget, asked, added } = storeHolding(0, 0);
    await budget.refusal('me@example.com', NOW);
    await budget.spend('me@example.com', NOW, 3);
    await budget.spend('me@example.com', new Date('2026-12-18T08:00:00Z'), 3);
    expect(asked.map((entry) => entry.day)).toEqual(['2026-12-17']);
    expect(added.map((entry) => entry.day)).toEqual(['2026-12-17', '2026-12-18']);
  });

  it('gives the store one key per account whatever the case, and never the address', async () => {
    const { budget, added } = storeHolding(0, 0);
    await budget.spend('Me@Example.com', NOW, 1);
    await budget.spend('me@example.com', NOW, 1);
    await budget.spend('you@example.com', NOW, 1);
    expect(added[0]?.account).toMatch(/^[0-9a-f]{64}$/);
    expect(added[1]?.account).toBe(added[0]?.account);
    expect(added[2]?.account).not.toBe(added[0]?.account);
  });

  it('writes nothing for a tool that called nothing', async () => {
    const { budget, added } = storeHolding(0, 0);
    await budget.spend('me@example.com', NOW, 0);
    expect(added).toEqual([]);
  });

  it('lets tools run when the count cannot be read or written', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const budget = makeBudget(() => {
      throw new Error('store down');
    });
    expect(await budget.refusal('me@example.com', NOW)).toBeUndefined();
    await expect(budget.spend('me@example.com', NOW, 2)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('logs a refusal without naming the account', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await storeHolding(1500, 1900).budget.refusal('me@example.com', NOW);
    expect(warn.mock.calls).toEqual([['Tasks budget refused a tool: account limit (account 1500, total 1900)']]);
  });
});

describe('countingFetch', () => {
  it('counts every request sent, the failed ones included', async () => {
    const answers = [async () => new Response('{}'), async () => new Response('', { status: 500 }), () => Promise.reject(new Error('offline'))];
    const counted = countingFetch(() => answers.shift()!());
    await counted.fetchFn('https://tasks.googleapis.com/a');
    await counted.fetchFn('https://tasks.googleapis.com/b');
    await expect(counted.fetchFn('https://tasks.googleapis.com/c')).rejects.toThrow('offline');
    expect(counted.calls()).toBe(3);
  });
});
