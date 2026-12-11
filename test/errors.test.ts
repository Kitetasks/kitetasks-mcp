import { describe, expect, it } from 'vitest';
import { ConflictError, RemoteDeleteError } from '../src/google/mutations';
import { InvalidIdError, NetworkError, TasksApiError } from '../src/google/tasks-client';
import { NotesTooLongError } from '../src/notes/encoder';
import { describeError, ToolError } from '../src/tools/errors';

const EMAIL = 'me@example.com';

describe('describeError', () => {
  it('shows a ToolError as it is', () => {
    expect(describeError(new ToolError('Exactly this.'), EMAIL)).toBe('Exactly this.');
  });

  it('asks to reconnect when Google rejects the token', () => {
    expect(describeError(new TasksApiError(401, '{"error":{"message":"Invalid Credentials"}}', false), EMAIL)).toBe(
      'Google rejected the sign-in for me@example.com. Reconnect KiteTasks and try again.',
    );
  });

  it('uses the Swift texts for a conflict, a remote delete and notes that are too long', () => {
    expect(describeError(new ConflictError('t1', { id: 't1', status: 'needsAction' }), EMAIL)).toBe(
      'Google Tasks request failed: This task was changed elsewhere. Refresh and try again.',
    );
    expect(describeError(new RemoteDeleteError('t1'), EMAIL)).toBe(
      'Google Tasks request failed: This task was deleted on another device.',
    );
    expect(describeError(new NotesTooLongError(9000), EMAIL)).toBe(
      'These notes are too long for Google Tasks (9000 characters; the limit is 8192). Shorten the note text.',
    );
  });

  it('prefixes every other failure', () => {
    expect(describeError(new TasksApiError(404, '{"error":{"message":"Task not found."}}', false), EMAIL)).toBe(
      'Google Tasks request failed: HTTP 404: Task not found.',
    );
    expect(describeError(new NetworkError(), EMAIL)).toBe(
      'Google Tasks request failed: Could not reach Google Tasks. Try again.',
    );
    expect(describeError(new InvalidIdError('..'), EMAIL)).toBe(
      "Google Tasks request failed: Could not build a valid request URL from '..'.",
    );
    expect(describeError('boom', EMAIL)).toBe('Google Tasks request failed: boom');
  });
});
