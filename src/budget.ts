// The daily budget for Google Tasks requests. Google's quota for the Tasks API is per Google
// Cloud project, so the KiteTasks apps share it with this server: without a limit here, one
// AI app calling in a loop could use it up and stop the apps for everyone.
//
// A tool is refused before it starts, never halfway, so the tool that reaches a limit runs to
// its end and the count can finish slightly over.
import type { FetchFn } from './env';
import { dayBounds } from './plan/events';
import { todayIn } from './plan/zoned-time';

/** For everyone together. */
export const TOTAL_CALLS_PER_DAY = 8000;
/** For one Google account. */
export const ACCOUNT_CALLS_PER_DAY = 1500;

/** Google's quota day starts at midnight here. */
const QUOTA_ZONE = 'America/Los_Angeles';

/** Requests sent so far in one day. */
export interface Usage {
  account: number;
  total: number;
}

/** Where the counts live: TasksUsage, in the Worker. */
export interface UsageStore {
  used(day: string, account: string): Promise<Usage>;
  add(day: string, account: string, calls: number): Promise<void>;
}

/** Neither method rejects: with the counts out of reach, tools run uncounted. */
export interface Budget {
  /** Why a tool may not run now, as text for the person, or undefined when it may. */
  refusal(email: string, now: Date): Promise<string | undefined>;
  /** Records what a tool sent. */
  spend(email: string, now: Date, calls: number): Promise<void>;
}

/** `store` is called for each use: a Durable Object stub belongs to the request that made it. */
export function makeBudget(store: () => UsageStore): Budget {
  return {
    async refusal(email, now) {
      const day = todayIn(QUOTA_ZONE, now);
      let used: Usage;
      try {
        used = await store().used(day, await accountKey(email));
      } catch (error) {
        console.warn(`Tasks budget could not be read: ${String(error)}`);
        return undefined;
      }
      const limit = used.account >= ACCOUNT_CALLS_PER_DAY ? 'account' : used.total >= TOTAL_CALLS_PER_DAY ? 'total' : undefined;
      if (limit === undefined) return undefined;
      console.warn(`Tasks budget refused a tool: ${limit} limit (account ${used.account}, total ${used.total})`);
      const reached =
        limit === 'account'
          ? `This Google account has used its daily limit of ${ACCOUNT_CALLS_PER_DAY} Google Tasks requests from AI apps through KiteTasks.`
          : 'KiteTasks has used its daily limit of Google Tasks requests from AI apps, shared by everyone who connects one.';
      const reset = new Date(dayBounds(day, QUOTA_ZONE).end).toISOString().replace('.000Z', 'Z');
      return `${reached} Nothing was read or changed. The limit resets at ${reset} (midnight Pacific time).`;
    },

    async spend(email, now, calls) {
      if (calls === 0) return;
      try {
        await store().add(todayIn(QUOTA_ZONE, now), await accountKey(email), calls);
      } catch (error) {
        console.warn(`Tasks budget could not be written: ${String(error)}`);
      }
    },
  };
}

/** The account as the store knows it: a SHA-256 of the address, so no address is kept. */
async function accountKey(email: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.toLowerCase()));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** `fetchFn`, counting each request sent. Google counts a request it refuses too. */
export function countingFetch(fetchFn: FetchFn): { fetchFn: FetchFn; calls: () => number } {
  let sent = 0;
  return {
    fetchFn: (input, init) => {
      sent += 1;
      return fetchFn(input, init);
    },
    calls: () => sent,
  };
}
