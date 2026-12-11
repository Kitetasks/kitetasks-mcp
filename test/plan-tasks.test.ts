import { describe, expect, it } from 'vitest';
import { PLAN_QUEUE_CAP, planTasks } from '../src/plan/tasks';
import type { TaskDTO } from '../src/tools/dto';

const DATE = '2026-11-27';

const task = (id: string, fields: Partial<TaskDTO> = {}): TaskDTO => ({
  id,
  title: id,
  status: 'needsAction',
  listId: 'inbox',
  listTitle: 'Inbox',
  ...fields,
});

const ids = (tasks: { id: string }[]) => tasks.map((t) => t.id);

describe('planTasks', () => {
  it('keeps open tasks due on or before the date, leaving out completed, undated and later ones', () => {
    const plan = planTasks({
      tasks: [
        task('today', { due: DATE }),
        task('overdue', { due: '2026-11-20' }),
        task('later', { due: '2026-11-28' }),
        task('undated'),
        task('done', { due: DATE, status: 'completed' }),
        task('pinned', { due: DATE, time: '10:00' }),
      ],
      date: DATE,
    });
    expect(ids(plan.pinned)).toEqual(['pinned']);
    expect(ids(plan.queue)).toEqual(['overdue', 'today']);
  });

  it('pins the tasks due on the date with a time, by time then list order', () => {
    const plan = planTasks({
      tasks: [
        task('afternoon', { due: DATE, time: '15:00' }),
        task('morning', { due: DATE, time: '09:30' }),
        task('afternoon-2', { due: DATE, time: '15:00', listId: 'work', listTitle: 'Work' }),
        task('overdue-timed', { due: '2026-11-26', time: '08:00' }),
      ],
      date: DATE,
    });
    expect(plan.pinned).toStrictEqual([
      task('morning', { due: DATE, time: '09:30' }),
      task('afternoon', { due: DATE, time: '15:00' }),
      task('afternoon-2', { due: DATE, time: '15:00', listId: 'work', listTitle: 'Work' }),
    ]);
    expect(ids(plan.queue)).toEqual(['overdue-timed']);
  });

  it('says on today whether each pinned time has passed', () => {
    const plan = planTasks({
      tasks: [task('morning', { due: DATE, time: '09:30' }), task('now', { due: DATE, time: '15:00' })],
      date: DATE,
      nowHm: '15:00',
    });
    expect(plan.pinned.map((t) => [t.id, t.timePassed])).toEqual([
      ['morning', true],
      ['now', false],
    ]);
  });

  it("queues overdue tasks oldest first, then the date's untimed tasks, each by priority then list order", () => {
    const plan = planTasks({
      tasks: [
        task('a', { due: DATE }),
        task('b', { due: '2026-11-20', priority: 'low' }),
        task('c', { due: DATE, priority: 'urgent' }),
        task('d', { due: '2026-11-25', priority: 'urgent' }),
        task('e', { due: '2026-11-20', priority: 'high' }),
        task('f', { due: DATE, priority: 'medium', listId: 'work', listTitle: 'Work' }),
        task('g', { due: '2026-11-20' }),
        task('h', { due: DATE, priority: 'medium' }),
      ],
      date: DATE,
    });
    expect(ids(plan.queue)).toEqual(['e', 'b', 'g', 'd', 'c', 'f', 'h', 'a']);
    expect(plan.queue.map((t) => t.daysOverdue)).toEqual([7, 7, 7, 2, undefined, undefined, undefined, undefined]);
    expect(plan.queue[4]).not.toHaveProperty('daysOverdue');
  });

  it('counts days overdue in calendar days, across month and year boundaries', () => {
    const plan = planTasks({
      tasks: [task('month', { due: '2026-12-31' }), task('year', { due: '2025-12-15' })],
      date: '2027-01-02',
    });
    expect(plan.queue.map((t) => [t.id, t.daysOverdue])).toEqual([
      ['year', 383],
      ['month', 2],
    ]);
  });

  it('names the parent of each subtask from the same read, and leaves it out when the parent is not there', () => {
    const plan = planTasks({
      tasks: [
        task('report', { title: 'Write the report' }),
        task('draft', { title: 'Draft', due: DATE, parent: 'report' }),
        task('review', { title: 'Review', due: DATE, time: '16:00', parent: 'report' }),
        task('orphan', { title: 'Orphan', due: DATE, parent: 'completed-parent' }),
      ],
      date: DATE,
    });
    expect(plan.queue).toStrictEqual([
      { ...task('draft', { title: 'Draft', due: DATE, parent: 'report' }), parentTitle: 'Write the report' },
      task('orphan', { title: 'Orphan', due: DATE, parent: 'completed-parent' }),
    ]);
    expect(plan.pinned[0]?.parentTitle).toBe('Write the report');
  });

  it('caps the queue and keeps the full count; the totals count every task', () => {
    const overdue = Array.from({ length: 45 }, (_, i) => task(`o${i}`, { due: '2026-11-01' }));
    const plan = planTasks({
      tasks: [
        ...overdue,
        task('p1', { due: DATE, time: '09:00' }),
        task('p2', { due: DATE, time: '10:00' }),
        task('t1', { due: DATE }),
        task('t2', { due: DATE }),
        task('t3', { due: DATE }),
      ],
      date: DATE,
    });
    expect(PLAN_QUEUE_CAP).toBe(40);
    expect(plan.queue).toHaveLength(40);
    expect(ids(plan.queue)).toEqual(ids(overdue.slice(0, 40)));
    expect(plan.queueTotal).toBe(48);
    expect(plan.totals).toStrictEqual({ overdue: 45, dueToday: 5 });
  });
});
