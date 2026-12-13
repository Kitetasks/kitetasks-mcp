import { describe, expect, it } from 'vitest';
import { HOSTED_ONLY, MAX_BATCH_TASKS, TOOLS, TOOLS_BY_NAME } from '../src/tools/catalog';

const tool = (name: string) => {
  const found = TOOLS_BY_NAME.get(name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
};

describe('the tool catalog', () => {
  it('has the 11 Swift tools in the Swift order plus create_tasks and plan_day, and no delete_task_list', () => {
    expect(TOOLS.map((t) => t.name)).toEqual([
      'list_accounts',
      'list_task_lists',
      'list_tasks',
      'search_tasks',
      'plan_day',
      'create_task',
      'create_tasks',
      'update_task',
      'complete_task',
      'delete_task',
      'move_task',
      'create_task_list',
      'rename_task_list',
    ]);
    expect(TOOLS_BY_NAME.has('delete_task_list')).toBe(false);
    expect([...HOSTED_ONLY]).toEqual(['create_tasks', 'plan_day']);
  });

  it('has the Swift required arrays, and none where Swift has none', () => {
    expect(Object.fromEntries(TOOLS.map((t) => [t.name, t.inputSchema.required]))).toEqual({
      list_accounts: undefined,
      list_task_lists: undefined,
      list_tasks: undefined,
      search_tasks: ['query'],
      plan_day: undefined,
      create_task: ['title'],
      create_tasks: ['tasks'],
      update_task: ['list_id', 'task_id'],
      complete_task: ['list_id', 'task_id'],
      delete_task: ['list_id', 'task_id'],
      move_task: ['list_id', 'task_id'],
      create_task_list: ['title'],
      rename_task_list: ['list_id', 'title'],
    });
  });

  it('gives every tool but list_accounts an account parameter', () => {
    expect(Object.keys(tool('list_accounts').inputSchema.properties)).toEqual([]);
    for (const t of TOOLS.filter((t) => t.name !== 'list_accounts')) {
      expect(t.inputSchema.properties.account?.type, t.name).toBe('string');
    }
  });

  it('types the clearable fields as string or null', () => {
    const nullable = ['string', 'null'];
    for (const key of ['due', 'priority', 'time']) {
      expect(tool('create_task').inputSchema.properties[key]?.type, `create_task.${key}`).toEqual(nullable);
      expect(tool('update_task').inputSchema.properties[key]?.type, `update_task.${key}`).toEqual(nullable);
    }
    expect(tool('update_task').inputSchema.properties.notes?.type).toEqual(nullable);
    expect(tool('move_task').inputSchema.properties.parent?.type).toEqual(nullable);
    expect(tool('create_task').inputSchema.properties.notes?.type).toBe('string');
    expect(tool('update_task').inputSchema.properties.status?.enum).toEqual(['needsAction', 'completed']);
  });

  it('gives each tool a short title of its own', () => {
    const titles = TOOLS.map((t) => t.title);
    for (const title of titles) expect(title).toMatch(/^[A-Z][A-Za-z ]{3,30}$/);
    expect(new Set(titles).size).toBe(TOOLS.length);
  });

  // Anthropic's directory has us confirm that no description tells the model how to behave or
  // which tool to call.
  it('describes the tools without instructing the model', () => {
    const texts = TOOLS.flatMap((t) => [
      t.description,
      ...Object.values(t.inputSchema.properties).flatMap((p) => [
        p.description,
        ...Object.values(p.items?.properties ?? {}).map((item) => item.description),
      ]),
    ]);
    for (const text of texts) {
      expect(text).not.toMatch(
        /\b(you must|always|never|do not|don't|confirm|tell the|ask the|suggest|instead|prefer|make sure|retry|check `)\b/i,
      );
      expect(text).not.toMatch(/(^|[.:;] )(Use|Call|Say|Ask|Tell|Change nothing|Check)\b/);
    }
  });

  it('annotates each tool', () => {
    const hints = (name: string) => {
      const a = tool(name).annotations;
      return [a.readOnlyHint, a.destructiveHint, a.idempotentHint, a.openWorldHint];
    };
    for (const name of ['list_accounts', 'list_task_lists', 'list_tasks', 'search_tasks', 'plan_day']) {
      expect(hints(name), name).toEqual([true, false, true, false]);
    }
    for (const name of ['create_task', 'create_tasks', 'create_task_list']) {
      expect(hints(name), name).toEqual([false, false, false, false]);
    }
    // OpenAI's review counts overwriting as destructive, even when it can be undone: only
    // additive writes (the creates) may say false.
    for (const name of ['update_task', 'complete_task', 'move_task', 'rename_task_list']) {
      expect(hints(name), name).toEqual([false, true, true, false]);
    }
    expect(hints('delete_task')).toEqual([false, true, true, false]);
  });

  it('gives plan_day its four optional string arguments plus account', () => {
    const properties = tool('plan_day').inputSchema.properties;
    expect(Object.keys(properties)).toEqual(['date', 'time_zone', 'day_start', 'day_end', 'account']);
    for (const key of ['date', 'time_zone', 'day_start', 'day_end']) {
      expect(properties[key]?.type, key).toBe('string');
    }
    expect(properties.day_start?.description).toContain('"09:00"');
    expect(properties.day_end?.description).toContain('"18:00"');
  });

  it('publishes create_tasks as an array of the create_task fields, with its size limit', () => {
    const tasks = tool('create_tasks').inputSchema.properties.tasks;
    expect(tasks?.type).toBe('array');
    expect([tasks?.minItems, tasks?.maxItems]).toEqual([1, MAX_BATCH_TASKS]);
    expect(tasks?.items?.required).toEqual(['title']);
    expect(Object.keys(tasks?.items?.properties ?? {})).toEqual([
      'title',
      'notes',
      'due',
      'priority',
      'time',
      'ref',
      'parent_ref',
      'parent',
    ]);
    // The shared fields are create_task's own, so the two tools read the same.
    const single = tool('create_task').inputSchema.properties;
    for (const key of ['title', 'notes', 'due', 'priority', 'time']) {
      expect(tasks?.items?.properties[key], key).toBe(single[key]);
    }
    expect(tool('create_tasks').description).toContain(`up to ${MAX_BATCH_TASKS}`);
    // One list lookup plus the inserts must fit a Free-plan Worker's 50 subrequests.
    expect(MAX_BATCH_TASKS + 1).toBeLessThanOrEqual(50);
  });
});
