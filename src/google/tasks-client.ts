// The Google Tasks REST API, as far as the tools need it.
import type { FetchFn } from '../env';
import { InvalidIdError, NetworkError, type RequestOptions, TasksApiError, paged, request, segment } from './http';
import { sortedByPosition } from './task-order';

export { InvalidIdError, NetworkError, TasksApiError };

const BASE_URL = 'https://tasks.googleapis.com/tasks/v1';

// Never `= fetch`: a Worker throws when fetch is called with another `this`.
const defaultFetch: FetchFn = (input, init) => fetch(input, init);

export interface GoogleTaskList {
  id: string;
  title: string;
}

export type TaskStatus = 'needsAction' | 'completed';

export interface GoogleTask {
  id: string;
  etag?: string;
  /** Google omits it on an untitled task. */
  title?: string;
  notes?: string;
  /** RFC 3339; only the date part means anything. */
  due?: string;
  status: TaskStatus;
  parent?: string;
  deleted?: boolean;
  /** Google's sibling order, compared as plain strings. */
  position?: string;
}

/** The fields one write changes. `null` clears the field. */
export interface TaskPatch {
  title?: string;
  notes?: string | null;
  due?: string | null;
  status?: TaskStatus;
}

/** Every method is async, so a refused id is a rejected promise, never a synchronous throw. */
export class TasksClient {
  constructor(
    private readonly accessToken: string,
    private readonly fetchFn: FetchFn = defaultFetch,
  ) {}

  async listTaskLists(): Promise<GoogleTaskList[]> {
    return this.paged<GoogleTaskList>('/users/@me/lists', { maxResults: '100' });
  }

  async insertTaskList(title: string): Promise<GoogleTaskList> {
    return this.request('POST', '/users/@me/lists', { body: { title } });
  }

  async patchTaskList(listId: string, title: string): Promise<GoogleTaskList> {
    return this.request('PATCH', `/users/@me/lists/${segment(listId)}`, { body: { title } });
  }

  async listTasks(listId: string, options: { includeCompleted?: boolean } = {}): Promise<GoogleTask[]> {
    // Google answers `updated`-descending; the user's order is by position.
    const items = await this.paged<GoogleTask>(`/lists/${segment(listId)}/tasks`, {
      showAssigned: 'true',
      maxResults: '100',
      ...(options.includeCompleted && { showHidden: 'true', showCompleted: 'true' }),
    });
    return sortedByPosition(items);
  }

  async getTask(listId: string, taskId: string): Promise<GoogleTask> {
    return this.request('GET', `/lists/${segment(listId)}/tasks/${segment(taskId)}`);
  }

  /** `previous` is the sibling to land after. Without it the task is first among its siblings. */
  async insertTask(
    listId: string,
    body: { title: string; notes?: string; due?: string },
    parent?: string,
    previous?: string,
  ): Promise<GoogleTask> {
    return this.request('POST', `/lists/${segment(listId)}/tasks`, { query: { parent, previous }, body });
  }

  async patchTask(listId: string, taskId: string, body: TaskPatch, ifMatch?: string): Promise<GoogleTask> {
    return this.request('PATCH', `/lists/${segment(listId)}/tasks/${segment(taskId)}`, { body, ifMatch });
  }

  async moveTask(
    listId: string,
    taskId: string,
    params: { parent?: string; previous?: string; destinationTasklist?: string },
  ): Promise<GoogleTask> {
    return this.request('POST', `/lists/${segment(listId)}/tasks/${segment(taskId)}/move`, { query: params });
  }

  async deleteTask(listId: string, taskId: string): Promise<void> {
    await this.request('DELETE', `/lists/${segment(listId)}/tasks/${segment(taskId)}`);
  }

  private paged<T>(path: string, query: Record<string, string | undefined>): Promise<T[]> {
    return paged<T>(this.fetchFn, this.accessToken, BASE_URL, path, query);
  }

  private request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    return request<T>(this.fetchFn, this.accessToken, BASE_URL, method, path, options);
  }
}
