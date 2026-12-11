import { describe, expect, it } from 'vitest';
import { sortedByPosition } from '../src/google/task-order';
import { type GoogleTask, TasksClient } from '../src/google/tasks-client';
import { googleMock } from './google-mock';

const pos = (n: number) => String(n).padStart(20, '0');
const task = (id: string, position?: string, parent?: string): GoogleTask => ({
  id,
  status: 'needsAction',
  ...(position !== undefined && { position }),
  ...(parent !== undefined && { parent }),
});
const ids = (tasks: GoogleTask[]) => tasks.map((t) => t.id);

describe('sortedByPosition', () => {
  it('orders top-level tasks by position', () => {
    expect(ids(sortedByPosition([task('c', pos(3)), task('a', pos(1)), task('b', pos(2))]))).toEqual(['a', 'b', 'c']);
  });

  it('puts each parent right before its own children, by position', () => {
    const tasks = [
      task('c2', pos(2), 'p2'),
      task('p2', pos(5)),
      task('c1', pos(1), 'p1'),
      task('p1', pos(3)),
      task('c0', pos(0), 'p2'),
    ];
    expect(ids(sortedByPosition(tasks))).toEqual(['p1', 'c1', 'p2', 'c0', 'c2']);
  });

  it('puts a task with no position after positioned ones, in arrival order', () => {
    const tasks = [task('x'), task('b', pos(2)), task('y'), task('a', pos(1))];
    expect(ids(sortedByPosition(tasks))).toEqual(['a', 'b', 'x', 'y']);
  });

  it('puts an orphan, whose parent is not in the list, last', () => {
    const tasks = [task('orphan', pos(0), 'gone'), task('b', pos(2)), task('a', pos(1))];
    expect(ids(sortedByPosition(tasks))).toEqual(['a', 'b', 'orphan']);
  });

  it('does not interleave the children of two parents with the same position', () => {
    const tasks = [
      task('q1', pos(1), 'q'),
      task('p1', pos(1), 'p'),
      task('p', pos(7)),
      task('q', pos(7)),
      task('q2', pos(2), 'q'),
      task('p2', pos(2), 'p'),
    ];
    expect(ids(sortedByPosition(tasks))).toEqual(['p', 'p1', 'p2', 'q', 'q1', 'q2']);
  });

  it('places a grandchild under its own parent', () => {
    const tasks = [
      task('child2', pos(2), 'root'),
      task('grand', pos(1), 'child1'),
      task('root', pos(1)),
      task('child1', pos(1), 'root'),
    ];
    expect(ids(sortedByPosition(tasks))).toEqual(['root', 'child1', 'grand', 'child2']);
  });
});

describe('TasksClient.listTasks order', () => {
  it('returns position order when Google answers updated-descending', async () => {
    const { fetchFn } = googleMock(() => ({
      body: { items: [task('c1', pos(1), 'b'), task('a', pos(2)), task('b', pos(1))] },
    }));
    expect(ids(await new TasksClient('tok', fetchFn).listTasks('L1'))).toEqual(['b', 'c1', 'a']);
  });
});
