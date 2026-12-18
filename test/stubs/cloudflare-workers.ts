// Stands in for `cloudflare:workers` under Vitest. See vitest.config.ts.
export class WorkerEntrypoint {}
export class DurableObject {
  constructor(
    protected readonly ctx: unknown,
    protected readonly env: unknown,
  ) {}
}
export const env = {};
