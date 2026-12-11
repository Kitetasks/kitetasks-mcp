// The tasks side of `plan_day`: what is pinned at a time on the plan date, and a ranked
// queue of what is overdue or due. Tasks have no length, so none is ever invented here.
import { PRIORITY_RANK } from '../notes/parser';
import type { TaskDTO } from '../tools/dto';

/** Keeps the result readable on an account with a large overdue backlog. */
export const PLAN_QUEUE_CAP = 40;

const DAY_MS = 86_400_000;

/** A task as `list_tasks` shows it, plus what the plan knows about it. */
export interface PlanTask extends TaskDTO {
  /** Overdue tasks only: whole days between the due date and the plan date. */
  daysOverdue?: number;
  /** Subtasks whose parent is in the same read. */
  parentTitle?: string;
}

export interface PinnedTask extends PlanTask {
  /** Present only when the plan date is today: the task's time is before now. */
  timePassed?: boolean;
}

export interface TaskPlan {
  /** Due on the plan date with a time, by time. */
  pinned: PinnedTask[];
  /** Overdue, oldest first, then due on the plan date without a time; at most `PLAN_QUEUE_CAP`. */
  queue: PlanTask[];
  /** The queue's length before the cap. */
  queueTotal: number;
  /** Every overdue task, and every open task due on the plan date, pinned included. */
  totals: { overdue: number; dueToday: number };
}

export interface PlanTasksInput {
  /** Every open task read, in list order then position: that order breaks ties. */
  tasks: TaskDTO[];
  /** `YYYY-MM-DD`. */
  date: string;
  /** The current `HH:mm` in the plan's zone, set only when the plan date is today. */
  nowHm?: string;
}

type Dated = TaskDTO & { due: string };

const rank = (task: TaskDTO) => (task.priority === undefined ? 0 : PRIORITY_RANK[task.priority]);
const byPriority = (a: TaskDTO, b: TaskDTO) => rank(b) - rank(a);
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Array sort is stable, so every ordering below keeps the input order on ties. */
export function planTasks({ tasks, date, nowHm }: PlanTasksInput): TaskPlan {
  const titles = new Map(tasks.map((task) => [task.id, task.title]));
  const withParent = (task: TaskDTO): PlanTask => {
    const parentTitle = task.parent === undefined ? undefined : titles.get(task.parent);
    return parentTitle === undefined ? task : { ...task, parentTitle };
  };

  // `due` is `yyyy-MM-dd`, so string order is date order.
  const open = tasks.filter(
    (task): task is Dated => task.status === 'needsAction' && task.due !== undefined && task.due <= date,
  );
  const overdue = open.filter((task) => task.due < date);
  const dueToday = open.filter((task) => task.due === date);

  const pinned = dueToday
    .filter((task): task is Dated & { time: string } => task.time !== undefined)
    .sort((a, b) => compare(a.time, b.time))
    .map((task) => ({ ...withParent(task), ...(nowHm !== undefined && { timePassed: task.time < nowHm }) }));

  const queue = [
    ...overdue
      .sort((a, b) => compare(a.due, b.due) || byPriority(a, b))
      .map((task) => ({ ...withParent(task), daysOverdue: (Date.parse(date) - Date.parse(task.due)) / DAY_MS })),
    ...dueToday
      .filter((task) => task.time === undefined)
      .sort(byPriority)
      .map(withParent),
  ];

  return {
    pinned,
    queue: queue.slice(0, PLAN_QUEUE_CAP),
    queueTotal: queue.length,
    totals: { overdue: overdue.length, dueToday: dueToday.length },
  };
}
