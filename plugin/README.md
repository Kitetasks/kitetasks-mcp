# KiteTasks for Google Tasks

Plan your day and manage your Google Tasks by asking. This plugin connects your AI app to the
free hosted KiteTasks server and adds two skills:

- **plan-my-day** plans a day from your open tasks and that day's Google Calendar events: each
  meeting, the free time between them, and which tasks fit where.
- **capture-tasks** turns notes, an email or a project plan into tasks, with due dates, reminder
  times, priorities and subtasks.

You can also find, edit, complete, move and delete tasks, and create and rename task lists. Your
tasks stay in Google Tasks, so you see every change in Gmail, on your phone and in any other app
that uses Google Tasks.

## Try it

- "Plan my day around my meetings."
- "Turn these meeting notes into tasks with due dates."
- "What's overdue, and what's due this week?"
- "Remind me to call the dentist tomorrow at 10:00, high priority."

## Sign in

The first time you use it, your browser opens a KiteTasks page where you approve the app, then
Google's own sign-in. Google asks for:

- **Google Tasks**, to read and change your tasks when you ask.
- **Google Calendar, read only**, for day plans. You can untick it: plans then use your tasks alone.

There is no API key and no Google Cloud project to set up. To disconnect, open
[mcp.kitetasks.com/disconnect](https://mcp.kitetasks.com/disconnect).

## What it can't do

It can't add or change calendar events, make a task repeat, or bring back a deleted task. Each
connection uses one Google account.

## Network and data

- The plugin contacts one address, `https://mcp.kitetasks.com/mcp`. It runs no code, scripts or
  hooks on your computer.
- The server reads and changes your tasks through Google's own API. It never stores your tasks or
  events. It keeps your Google sign-in, encrypted, so you don't have to sign in each time.
- What it keeps and for how long is in the [privacy policy](https://kitetasks.com/privacy#connecting-ai-apps).

## Help

Setup for each app: [kitetasks.com/mcp](https://kitetasks.com/mcp). Questions and problems:
[kitetasks.com/support](https://kitetasks.com/support). The server's source is in
[this repo](https://github.com/Kitetasks/kitetasks-mcp).

KiteTasks is not affiliated with Google. MIT licence.
