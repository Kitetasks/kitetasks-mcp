// The 13 tools. Eleven also exist in MCPToolCatalog.swift in the app repo, with the same names
// and properties: `catalog-drift` fails when those differ. create_tasks and plan_day exist
// only here (HOSTED_ONLY).
//
// The descriptions are this file's own. They state what a tool does, what it suits and what its
// result means, and never tell the model how to behave or which tool to call: Anthropic's
// directory has us confirm that, and catalog.test.ts checks it. Guidance belongs in
// plugin/skills. The Swift catalog, which is in no directory, keeps its instructions.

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
    'Google account email to act on, one of those list_accounts returns. Defaults to the active account.',
};

const due: ToolProperty = {
  type: NULLABLE_STRING,
  description:
    'Due date as an ISO-8601 date, e.g. "2026-08-01". Google Tasks due dates have no time of day. In update_task, omitting this field leaves the due date unchanged, and null or an empty string removes it.',
};

const priority: ToolProperty = {
  type: NULLABLE_STRING,
  description:
    'Task priority: "low", "medium", "high", or "urgent". Omitting it leaves the priority unset on a new task, or unchanged on an existing one. Null clears it.',
};

const time: ToolProperty = {
  type: NULLABLE_STRING,
  description:
    'Time of day for the task\'s reminder, as 24-hour "HH:mm" (e.g. "09:30"). Requires a due date — a time with no due date is dropped. Omitting it leaves the time unset on a new task, or unchanged on an existing one. Null clears it.',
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
    'The `ref` of an earlier item in this call to create this task as a subtask of. That item must be a top-level task: a subtask cannot have subtasks. Cannot be combined with parent.',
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
      'Lists the Google accounts signed in to KiteTasks and which one is active. Any of these emails is a valid `account` in the other tools.',
    inputSchema: { type: 'object', properties: {} },
    annotations: READ,
  },
  {
    name: 'list_task_lists',
    title: 'List task lists',
    description:
      'Lists an account\'s Google Tasks lists (e.g. "My Tasks", "Work"), with each list\'s id and title. These ids are the `list_id` values the other tools take.',
    inputSchema: { type: 'object', properties: { account } },
    annotations: READ,
  },
  {
    name: 'list_tasks',
    title: 'List tasks',
    description:
      "Lists open (and optionally completed) tasks, from one task list or, if list_id is omitted, from all of the account's lists. Returns each task's id, title, notes, due date, status and list. Suited to browsing or an overview; it does not filter by text.",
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
      "Finds tasks whose title or notes contain the given text, across the account's task lists. Suited to a task the user describes by a keyword or phrase.",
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
      "Returns what is needed to plan a day: the user's open tasks from every list and the events on every calendar they have ticked in Google Calendar, in their time zone. Read only. Suited to requests to plan a day, choose what to work on, or see what fits in a day. The result has fixed events, each with its calendar; all-day events; free gaps in the working window; tasks pinned at their reminder times; a ranked queue of overdue and due tasks; and totals. Events with `mine: false` are other people's time, and the user counts as free during them. Tasks have no stored length. A planned slot is saved as the task's `time` (with `due` as the plan date), which update_task sets; KiteTasks then reminds the user at that time. `calendar.status` is `not_connected` when calendar access was not granted; reconnecting KiteTasks and allowing calendar access grants it. `calendar.skipped` names calendars whose events are missing from the plan (for `too_many_events`, only that calendar's later events). `timeZoneSource` is `utc` when no time zone was given and the user's could not be read, so the plan is in UTC.",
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
      'Creates a task. Suited to a request to add, capture or remember something. A reminder needs both `due` and `time`: a due date alone does not schedule one.',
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
      `Creates several tasks in one call (up to ${MAX_BATCH_TASKS}), all in the same task list. Suited to an import, or a project broken into steps. The tasks are created in the order given and appear in that order at the top of the list. A task and its subtasks can be created together: the parent comes first and has a \`ref\`, and each subtask names it in \`parent_ref\`. The call is not all-or-nothing: \`results\` holds, for each item in the order given, either the created task or the error, and \`created\` and \`failed\` count them. Items that were created stay created when others fail, so repeating the whole call duplicates them.`,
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
      'Changes fields of an existing task: title, notes, due date, reminder time, priority and status. Only the fields passed are changed; omitted fields stay as they are.',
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
            'New status: "needsAction" (open) or "completed". Omit to leave unchanged. Completing a top-level task also completes its open subtasks.',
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
      'Marks a task as completed. Completing a top-level task also completes its open subtasks, as in the KiteTasks apps. Suited to a user saying they finished a task or want to check it off.',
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
      'Permanently deletes a task and all of its subtasks. This cannot be undone.',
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
      'Moves or reorders a task: changes its parent (making it a subtask or a top-level task), its position among its siblings, or its task list. Moving a task to a different list moves its subtasks with it. The title, notes, due date and status stay the same.',
    inputSchema: {
      type: 'object',
      properties: {
        list_id: text('The id of the task list the task currently belongs to.'),
        task_id: taskId,
        parent: {
          type: NULLABLE_STRING,
          description:
            'Id of the task to make this task a subtask of. In a move within the same list, omitting it keeps the current parent, and null makes the task top-level. In a move to a different list, the task becomes top-level unless this is the id of a task already in the destination list.',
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
      'Creates a new, empty Google Tasks list, e.g. for a new project.',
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
    description:
      'Renames an existing task list.',
    inputSchema: {
      type: 'object',
      properties: { list_id: text('The id of the task list to rename.'), title: text('New title for the task list.'), account },
      required: ['list_id', 'title'],
    },
    annotations: UPDATE,
  },
];

export const TOOLS_BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));
