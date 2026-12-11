// Turns whatever a tool threw into the text the model relays to the person.
// The texts are the Swift server's (MCPToolExecutor.describe).
import { TasksApiError } from '../google/tasks-client';
import { MAX_NOTES_CHARS, NotesTooLongError } from '../notes/encoder';

/** An error whose message is already the text to show. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolError';
  }
}

export function describeError(error: unknown, email: string): string {
  if (error instanceof ToolError) return error.message;
  if (error instanceof NotesTooLongError) {
    return `These notes are too long for Google Tasks (${error.currentChars} characters; the limit is ${MAX_NOTES_CHARS}). Shorten the note text.`;
  }
  if (error instanceof TasksApiError && error.status === 401) {
    return `Google rejected the sign-in for ${email}. Reconnect KiteTasks and try again.`;
  }
  return `Google Tasks request failed: ${error instanceof Error ? error.message : String(error)}`;
}
