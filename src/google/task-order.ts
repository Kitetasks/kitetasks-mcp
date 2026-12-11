import type { GoogleTask } from './tasks-client';

// A port of GoogleTaskService.sortedByPosition (KiteTasksCore). Google answers
// `updated`-descending; the user's order is: top-level tasks by `position`, each
// immediately followed by its own subtasks by `position`.
//
// Positions are compared as plain strings, never numerically: the Tasks reference
// defines the ordering as lexicographic over the position strings (zero-padded, so
// lexicographic equals numeric). A numeric compare would diverge if the format changed.

/** Sorts after every zero-padded digit position ("~" > "9"). */
const AFTER_POSITIONED = '~';

type Key = [anchorPosition: string, anchorIndex: number, tier: number, siblingPath: string, index: number];

const compareKeys = (a: Key, b: Key): number => {
  for (let i = 0; i < a.length; i++) {
    const left = a[i] as string | number;
    const right = b[i] as string | number;
    if (left < right) return -1;
    if (left > right) return 1;
  }
  return 0;
};

export function sortedByPosition(tasks: GoogleTask[]): GoogleTask[] {
  const indexById = new Map<string, number>();
  tasks.forEach((task, index) => {
    if (!indexById.has(task.id)) indexById.set(task.id, index);
  });

  // Key shape: (anchor position, anchor index, tier, sibling path, index). The anchor's
  // index separates groups whose anchor positions collide (a completed parent keeps a
  // stale position while Google renumbers the rest into the same range), so child
  // groups never interleave. Unknown-anchor tasks keep arrival order via the index.
  const key = (task: GoogleTask, index: number): Key => {
    const unanchored: Key = [AFTER_POSITIONED, index, 0, '', index];
    if (task.parent === undefined) return [task.position ?? AFTER_POSITIONED, index, 0, '', index];

    // Walk to the root ancestor (the API accepts grandchildren). Sibling positions
    // accumulate into a path, so a grandchild sorts right after its parent inside the
    // root's group. A broken chain or a cycle is unanchored.
    let path = task.position ?? AFTER_POSITIONED;
    let current = task;
    let steps = 0;
    while (current.parent !== undefined) {
      const parentIndex = indexById.get(current.parent);
      if (steps >= tasks.length || parentIndex === undefined) return unanchored;
      const parent = tasks[parentIndex] as GoogleTask;
      if (parent.parent === undefined) return [parent.position ?? AFTER_POSITIONED, parentIndex, 1, path, index];
      path = (parent.position ?? AFTER_POSITIONED) + path;
      current = parent;
      steps += 1;
    }
    return unanchored;
  };

  return tasks
    .map((task, index) => ({ task, key: key(task, index) }))
    .sort((a, b) => compareKeys(a.key, b.key))
    .map((entry) => entry.task);
}
