---
name: capture-tasks
description: Turn notes, an email, a meeting summary or a project plan the user shares into KiteTasks in Google Tasks, with due dates, reminder times, priorities and subtasks.
---

Use this when the user pastes or describes several things to do and wants them saved as tasks.

1. Draft the tasks from the text: a short title for each; a due date only when the text gives one, resolving words like "Friday" against today's date; a reminder time only when the text gives a time; a priority only when the text says something is urgent or important. Make the steps of one piece of work subtasks of it. Never invent dates or details.
2. If the user didn't name a list, call `list_task_lists` and ask which one to use, or call `create_task_list` if they want a new one.
3. When there are more than a few tasks, show the draft and wait for the user to confirm it before creating anything.
4. Create the tasks with one `create_tasks` call (up to 40), listing each parent before its subtasks. For a single task, use `create_task`.
5. Report what was created. If some items failed, retry only those: retrying the whole call would duplicate the tasks that were already created.
