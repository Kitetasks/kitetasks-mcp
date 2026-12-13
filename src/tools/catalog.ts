// The 13 tools. Eleven are copied from MCPToolCatalog.swift in the app repo: names,
// descriptions, property descriptions and required arrays verbatim. The descriptions are
// prompt text a model reads to choose a tool and fill its arguments. Do not reword them
// here; change the Swift catalog first. `catalog-drift` fails when the two differ.
//
// create_tasks and plan_day are the exceptions: they exist only here (HOSTED_ONLY), so
// their text is this file's own.

// Type aliases, not interfaces: the SDK's Tool type has index signatures, and only an
// alias is assignable to one.
export type ToolProperty = {
  type: string | string[];
  description: string;
  enum?: string[];
  /** Only on an array of objects. */
  items?: { type: 'object'; properties: Record<string, ToolProperty>; required?: string[] };
  minItems?: number;
  maxItems?: number;
};

export type ToolDef = {
  name: string;
  /** The name a person sees in the client. Anthropic's directory requires one on every tool. */
  title: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, ToolProperty>; required?: string[] };
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
};

// Titles and annotations are new here; the Swift catalog has none. OpenAI's review counts overwriting as
// destructive even when it can be undone, so only the additive writes (creates) say false.
// openWorldHint is false throughout: every tool stays inside the signed-in account's tasks and calendars.
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const CREATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const UPDATE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
const DELETE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

// A clearable field is typed string-or-null: its description promises that null clears it,
// and a schema-validating client would reject null against a bare "string".
const NULLABLE_STRING = ['string', 'null'];

const account: ToolProperty = {
  type: 'string',
  description:
    "Google account email to act on. Omit to use the user's active account. Call list_accounts to see which accounts are signed in.",
};

const due: ToolProperty = {
  type: NULLABLE_STRING,
  description:
    'Due date as an ISO-8601 date, e.g. "2026-08-01". Google Tasks due dates have day granularity only — there is no time component, so do not include a time-of-day. For update_task: omit this field to leave the due date unchanged; pass null or an empty string to remove the due date entirely.',
};

const priority: ToolProperty = {
  type: NULLABLE_STRING,
  description:
    'Task priority: "low", "medium", "high", or "urgent". Omitting it leaves the priority unset on a new task, or unchanged on an existing one. Pass null to clear it.',
};

const time: ToolProperty = {
  type: NULLABLE_STRING,
  description:
    'Time of day for the task\'s reminder, as 24-hour "HH:mm" (e.g. "09:30"). Requires a due date — a time with no due date is dropped. Omitting it leaves the time unset on a new task, or unchanged on an existing one. Pass null to clear it.',
};

/** The tools the Swift catalog does not have. `catalog-drift` skips them. */
export const HOSTED_ONLY = new Set(['create_tasks', 'plan_day']);

/**
 * The most tasks one create_tasks call takes. One list lookup plus one insert per task
 * stays under the 50 subrequests a Free-plan Worker may make for one request.
 */
export const MAX_BATCH_TASKS = 40;

const taskId: ToolProperty = { type: 'string', description: 'The id of the task to act on.' };
const text = (description: string): ToolProperty => ({ type: 'string', description });
const ownListId = text('The id of the task list the task belongs to.');
const newTitle = text("The task's title. Required — this is the task's main text.");
const newNotes = text(
  'Optional free-text notes for the task — the note body only. Priority and reminder time are separate fields, not part of this text.',
);

/** One entry of create_tasks' `tasks`. The handler checks each entry against it. */
export const BATCH_TASK_PROPERTIES: Record<string, ToolProperty> = {
  title: newTitle,
  notes: newNotes,
  due,
  priority,
  time,
  ref: text(
    'A label you choose for this item, unique within the call (e.g. "t1"). It is echoed in the result, and a later item can name it in parent_ref. It is not stored on the task.',
  ),
  parent_ref: text(
    'The `ref` of an earlier item in this call to create this task as a subtask of. That item must be a top-level task: a subtask cannot have subtasks. Do not combine with parent.',
  ),
  parent: text(
    'Id of an existing task in the SAME list to create this task as a subtask of. Omit both parent and parent_ref to create a top-level task.',
  ),
};

export const TOOLS: ToolDef[] = [
  {
    name: 'list_accounts',
    title: 'List Google accounts',
    description:
      'List the Google accounts currently signed in to KiteTasks, and which one is active by default. Use this first when the user has (or might have) more than one account, or when an `account` argument to another tool needs a valid email.',
    inputSchema: { type: 'object', properties: {} },
    annotations: READ,
  },
  {
    name: 'list_task_lists',
    title: 'List task lists',
    description:
      'List the Google Tasks lists (e.g. "My Tasks", "Work") for an account, with each list\'s id and title. Use this to discover valid `list_id` values before calling list_tasks, create_task, or the other list-scoped tools.',
    inputSchema: { type: 'object', properties: { account } },
    annotations: READ,
  },
  {
    name: 'list_tasks',
    title: 'List tasks',
    description:
      "List open (and optionally completed) tasks, either from a single task list or, if list_id is omitted, from ALL of the account's task lists. Returns each task's id, title, notes, due date, status, and list. Use this to browse or get an overview; use search_tasks instead when the user gives you search words.",
    inputSchema: {
      type: 'object',
      properties: {
        account,
        list_id: text(
          "Restrict results to this task list's id (see list_task_lists). Omit to return tasks from ALL of the account's lists.",
        ),
        include_completed: {
          type: 'boolean',
          description: 'Include already-completed tasks in the results. Defaults to false (open tasks only).',
        },
      },
    },
    annotations: READ,
  },
  {
    name: 'search_tasks',
    title: 'Search tasks',
    description:
      "Search for tasks by matching text against title and notes across the account's task lists. Use this when the user describes a task (e.g. by a keyword or phrase) rather than asking to browse a whole list.",
    inputSchema: {
      type: 'object',
      properties: {
        query: text('Text to search for in task titles and notes. Case-insensitive substring match.'),
        account,
        include_completed: {
          type: 'boolean',
          description: 'Include already-completed tasks in the search results. Defaults to false (open tasks only).',
        },
      },
      required: ['query'],
    },
    annotations: READ,
  },
  {
    name: 'plan_day',
    title: 'Plan the day',
    description:
      "Plan the person's day. Reads their open tasks from every list and the events on every calendar they have ticked in Google Calendar, in their time zone, and returns: fixed events, each labelled with its calendar; all-day events; free gaps in the working window; tasks pinned at their reminder times; a ranked queue of overdue and due tasks; and totals. Use this when the person asks to plan their day, what to work on, or what fits in their day; for a plain list of tasks, use list_tasks. When listing events, say which calendar each is from. Events with `mine: false` are other people's time and do not block the person's. Suggest which queued tasks fit which free gaps, but tasks have no stored length: ask, or say what length you assumed. Change nothing unless the person asks. To save a slot, call update_task with the task's `time` (and `due` if it moves to the plan date): KiteTasks then reminds the person at that time. If `calendar.status` is `not_connected`, tell the person to reconnect KiteTasks and allow calendar access. If `calendar.skipped` names calendars, say their events are missing from the plan (for `too_many_events`, only that calendar's later events). If `timeZoneSource` is `utc`, say so and offer to plan in their time zone.",
    inputSchema: {
      type: 'object',
      properties: {
        date: text('The day to plan, as an ISO-8601 date, e.g. "2026-08-15". Defaults to today in the time zone used.'),
        time_zone: text(
          'IANA time zone name to plan in, e.g. "Europe/Madrid". Defaults to the time zone of the person\'s primary Google Calendar, or UTC when that cannot be read.',
        ),
        day_start: text('Start of the working window, as 24-hour "HH:mm". Defaults to "09:00".'),
        day_end: text(
          'End of the working window, as 24-hour "HH:mm"; must be after day_start. "24:00" is midnight at the end of the day. Defaults to "18:00".',
        ),
        account,
      },
    },
    annotations: READ,
  },
  {
    name: 'create_task',
    title: 'Create a task',
    description:
      'Create a new task. Use this when the user asks to add, capture, or remember something as a task. Pass `due` plus `time` to give the task a reminder — a due date alone does not schedule one.',
    inputSchema: {
      type: 'object',
      properties: {
        title: newTitle,
        notes: newNotes,
        due,
        priority,
        time,
        list_id: text(
          "The task list to create the task in (see list_task_lists). Omit to use the account's default task list.",
        ),
        parent: text(
          'Id of an existing task in the SAME list to create this task as a subtask of. Omit to create a top-level task.',
        ),
        account,
      },
      required: ['title'],
    },
    annotations: CREATE,
  },
  {
    name: 'create_tasks',
    title: 'Create several tasks',
    description:
      `Create several tasks in one call (up to ${MAX_BATCH_TASKS}), all in the same task list. Use this instead of repeated create_task calls when adding more than a few tasks, e.g. an import or a project broken into steps. The tasks are created in the order given and appear in that order at the top of the list. To create a task together with its subtasks, give the parent a \`ref\` and set \`parent_ref\` on each subtask, listing the parent first. The call is not all-or-nothing: \`results\` holds, for each item in the order given, either the created task or the error, and \`created\` and \`failed\` count them. Check \`failed\` and retry only the items that failed — retrying the whole call would duplicate the tasks that were created.`,
    inputSchema: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          description: `The tasks to create, 1 to ${MAX_BATCH_TASKS}, in the order they should appear.`,
          items: { type: 'object', properties: BATCH_TASK_PROPERTIES, required: ['title'] },
          minItems: 1,
          maxItems: MAX_BATCH_TASKS,
        },
        list_id: text(
          "The task list to create the tasks in (see list_task_lists). Omit to use the account's default task list.",
        ),
        account,
      },
      required: ['tasks'],
    },
    annotations: CREATE,
  },
  {
    name: 'update_task',
    title: 'Update a task',
    description:
      "Update fields on an existing task — title, notes, due date, and/or status. Only the fields you pass are changed; omitted fields are left as-is. Use complete_task instead of update_task's status field when you only want to mark a task done.",
    inputSchema: {
      type: 'object',
      properties: {
        list_id: ownListId,
        task_id: taskId,
        title: text('New title for the task. Omit to leave unchanged.'),
        notes: {
          type: NULLABLE_STRING,
          description:
            'New notes for the task — the free-text note body only. Omit to leave unchanged; pass null to clear it. Priority and reminder time are separate fields, not part of this text.',
        },
        due,
        priority,
        time,
        status: {
          type: 'string',
          enum: ['needsAction', 'completed'],
          description:
            'New status: "needsAction" (open) or "completed". Omit to leave unchanged. Completing a top-level task also completes its open subtasks, exactly as complete_task does — prefer complete_task when marking something done is all you want.',
        },
        account,
      },
      required: ['list_id', 'task_id'],
    },
    annotations: UPDATE,
  },
  {
    name: 'complete_task',
    title: 'Complete a task',
    description:
      'Mark a task as completed. Completing a top-level task also completes any of its subtasks that are still open, matching what happens in the app. Use this when the user says they finished, did, or want to check off a task.',
    inputSchema: {
      type: 'object',
      properties: { list_id: ownListId, task_id: taskId, account },
      required: ['list_id', 'task_id'],
    },
    annotations: UPDATE,
  },
  {
    name: 'delete_task',
    title: 'Delete a task',
    description:
      'Permanently deletes a task AND all of its subtasks. This cannot be undone — confirm with the user before calling this unless they were explicit about deleting, and if the task has subtasks, say so in that confirmation.',
    inputSchema: {
      type: 'object',
      properties: { list_id: ownListId, task_id: taskId, account },
      required: ['list_id', 'task_id'],
    },
    annotations: DELETE,
  },
  {
    name: 'move_task',
    title: 'Move a task',
    description:
      'Move or reorder a task: change its parent (make it a subtask or top-level task), its position among siblings, or which task list it belongs to. Use update_task instead if you only need to change title/notes/due/status. Moving a task to a different list moves its subtasks along with it.',
    inputSchema: {
      type: 'object',
      properties: {
        list_id: text('The id of the task list the task currently belongs to.'),
        task_id: taskId,
        parent: {
          type: NULLABLE_STRING,
          description:
            "Id of the task (in the same list) to make this task a subtask of. If destination_list_id is omitted or equals the task's current list (a same-list move/reorder): omitting parent leaves the task's current parent unchanged (top-level stays top-level; a subtask stays under the same parent); pass null explicitly to make it a top-level task. If destination_list_id names a DIFFERENT list (a cross-list move): the task's parent id from its OLD list is never valid in the new one, so omitting parent always makes it a top-level task there — pass an id of an existing task already in the destination list if you want it to land as a subtask there instead.",
        },
        previous: text(
          'Id of the sibling task this task should be positioned immediately after. Omit to place it first among its siblings.',
        ),
        destination_list_id: text(
          'Id of a different task list to move the task into. Omit to keep the task in its current list.',
        ),
        account,
      },
      required: ['list_id', 'task_id'],
    },
    annotations: UPDATE,
  },
  {
    name: 'create_task_list',
    title: 'Create a task list',
    description:
      "Create a new, empty Google Tasks list (e.g. for a new project or context). Use this before create_task when the user wants tasks organized under a list that doesn't exist yet.",
    inputSchema: {
      type: 'object',
      properties: { title: text('Title for the new task list.'), account },
      required: ['title'],
    },
    annotations: CREATE,
  },
  {
    name: 'rename_task_list',
    title: 'Rename a task list',
    description: 'Rename an existing task list.',
    inputSchema: {
      type: 'object',
      properties: { list_id: text('The id of the task list to rename.'), title: text('New title for the task list.'), account },
      required: ['list_id', 'title'],
    },
    annotations: UPDATE,
  },
];

export const TOOLS_BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));
