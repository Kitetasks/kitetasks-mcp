---
name: plan-my-day
description: Plan the user's day from their KiteTasks tasks and Google Calendar events, showing each meeting with its calendar, the gaps between them, and which tasks fit where.
---

Use this when the user asks what to work on today, to plan their day or another single day, or how to fit tasks around their meetings.

1. Call `plan_day`. Pass a date only for a day other than today, and a working window (day_start and day_end, as "HH:mm") only when the user gives their hours. If more than one account is signed in (see `list_accounts`), use the active one unless the user names another.
2. Show the day in time order: each event with its times and the calendar it comes from, then the gaps. Put all-day events on a line of their own. Events marked as not the user's (mine: false) are other people's time: show them as context, not as busy time.
3. Fit tasks into the gaps. Tasks pinned at a reminder time stay at that time. Take the queue in the order given: overdue first, then due today. Tasks have no stored length, so ask how long the main ones take, or say the length you assumed. If queueTotal is larger than the queue, say how many more tasks there are.
4. Pass on what the result flags. A calendar status of not_connected means the user should reconnect KiteTasks and allow calendar access. Calendars listed as skipped are missing from the plan. A time zone source of utc means the plan may be in the wrong time zone, so offer to plan in theirs.
5. Change nothing unless the user asks. To save a slot, call `update_task` with the task's time, and its due date if it moves to the planned day. To check a task off, call `complete_task`. Say what changed.
6. For more than one day, such as a week, call `list_tasks` instead and group the tasks by due date.
