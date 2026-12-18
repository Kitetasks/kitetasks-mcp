// The MCP server: the 13 tools, and the factory that builds a fresh server for each request.
import { Server } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { getMcpAuthContext } from 'agents/mcp/server';
import { type Budget, countingFetch } from './budget';
import type { GrantProps } from './env';
import { CalendarClient } from './google/calendar-client';
import { TasksClient } from './google/tasks-client';
import { TOOLS, TOOLS_BY_NAME } from './tools/catalog';
import { describeError } from './tools/errors';
import { planDay } from './tools/plan-day';
import { listAccounts, listTaskLists, listTasks, searchTasks, type ToolContext } from './tools/read';
import { type Args, validateArguments } from './tools/validate';
import {
  completeTask,
  createTask,
  createTaskList,
  createTasks,
  deleteTask,
  moveTask,
  renameTaskList,
  updateTask,
} from './tools/write';

const HANDLERS = new Map<string, (args: Args, ctx: ToolContext) => Promise<string>>([
  ['list_accounts', listAccounts],
  ['list_task_lists', listTaskLists],
  ['list_tasks', listTasks],
  ['search_tasks', searchTasks],
  ['plan_day', planDay],
  ['create_task', createTask],
  ['create_tasks', createTasks],
  ['update_task', updateTask],
  ['complete_task', completeTask],
  ['delete_task', deleteTask],
  ['move_task', moveTask],
  ['create_task_list', createTaskList],
  ['rename_task_list', renameTaskList],
]);

/** The one tool that sends Google nothing, so it runs whatever the budget says. */
const ASKS_GOOGLE_NOTHING = 'list_accounts';

const errorResult = (text: string): CallToolResult => ({ content: [{ type: 'text', text }], isError: true });

/** Runs one tool. Never throws: a failure is a result the model can read and act on. */
export async function callTool(name: string, args: Args | undefined, ctx: ToolContext): Promise<CallToolResult> {
  const tool = TOOLS_BY_NAME.get(name);
  const handler = HANDLERS.get(name);
  if (!tool || !handler) return errorResult(`Unknown tool: ${name}`);
  try {
    // Before the handler reads anything: see validate.ts for why.
    validateArguments(tool, args);
    const refusal = name === ASKS_GOOGLE_NOTHING ? undefined : await ctx.refusal();
    if (refusal !== undefined) return errorResult(refusal);
    return { content: [{ type: 'text', text: await handler(args ?? {}, ctx) }] };
  } catch (error) {
    return errorResult(describeError(error, ctx.email));
  }
}

// The title goes out twice: MCP clients read `title`, and Anthropic's directory form reads
// `annotations.title`.
const LISTED_TOOLS = TOOLS.map((tool) => ({ ...tool, annotations: { title: tool.title, ...tool.annotations } }));

/** `inBackground` keeps the Worker alive for work the answer does not wait for. */
export function createServer(budget: Budget, inBackground: (work: Promise<void>) => void): Server {
  // The low-level Server, not McpServer: it publishes each inputSchema exactly as the
  // catalog wrote it, with its ["string", "null"] types, and leaves validation to us.
  const server = new Server({ name: 'kitetasks', version: '0.1.0' }, { capabilities: { tools: { listChanged: false } } });

  server.setRequestHandler('tools/list', async () => ({ tools: LISTED_TOOLS }));

  server.setRequestHandler('tools/call', async (request): Promise<CallToolResult> => {
    // This request's grant. Read here, per call, so a refreshed Google token is always the one used.
    const props = getMcpAuthContext()?.props as Partial<GrantProps> | undefined;
    if (!props?.googleAccessToken || !props.email) {
      return errorResult('KiteTasks is not connected to a Google account. Reconnect KiteTasks and try again.');
    }
    const { email } = props;
    const google = countingFetch((input, init) => fetch(input, init));
    // callTool never throws, so what a failed tool sent is counted too.
    const result = await callTool(request.params.name, request.params.arguments, {
      client: new TasksClient(props.googleAccessToken, google.fetchFn),
      calendar: new CalendarClient(props.googleAccessToken),
      email,
      displayName: props.name ?? email,
      now: () => new Date(),
      refusal: () => budget.refusal(email, new Date()),
    });
    inBackground(budget.spend(email, new Date(), google.calls()));
    return result;
  });

  return server;
}
