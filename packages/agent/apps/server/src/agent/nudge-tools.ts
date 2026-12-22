import { type ToolSet, tool } from 'ai'
import { z } from 'zod'
import { getConnectorCatalog } from '../api/services/klavis'

const appNames = getConnectorCatalog()
  .map((server) => server.name)
  .join(', ')

// UI-control sentinel tools: the JSON text they return is intercepted by the chat UI to render
// interactive cards (schedule / app-connection). They are not browser actions, so they live with
// the agent rather than on the MCP browser surface.
/**
 * Sumo: the run waits while the user does a step only they can (a login, a
 * CAPTCHA, a code) in the named tab; returns what the model reads next.
 */
export type HandOff = (
  request: { page?: number; reason: string },
  signal?: AbortSignal,
) => Promise<string>

function sentinel(payload: Record<string, unknown>) {
  const text = JSON.stringify(payload)
  return {
    content: [{ type: 'text' as const, text }],
    isError: false,
  }
}

export function buildNudgeToolSet(
  options: { handOff?: HandOff } = {},
): ToolSet {
  const { handOff } = options
  return {
    ...(handOff && {
      ask_user_to_take_over: tool({
        description:
          'Call when a step only the user can do blocks the task: a login, a CAPTCHA, a two-factor or email code, a payment confirmation. The run waits (up to 15 minutes) while the user does it in that tab and clicks Done; then take a new snapshot of the page and continue the same task. Never ask for passwords or codes in chat, and never try to solve a CAPTCHA yourself.',
        inputSchema: z.object({
          page: z
            .number()
            .int()
            .optional()
            .describe('The page (tab) the user should take over.'),
          reason: z
            .string()
            .describe(
              'What the user needs to do, in a few plain words, e.g. "Log in to your Amazon account".',
            ),
        }),
        execute: async (args, { abortSignal }) => ({
          content: [
            {
              type: 'text' as const,
              text: await handOff(
                { page: args.page, reason: args.reason },
                abortSignal,
              ),
            },
          ],
          isError: false,
        }),
        toModelOutput: ({ output }) => ({
          type: 'text',
          value:
            (output as { content: { text?: string }[] }).content[0]?.text ?? '',
        }),
      }),
    }),
    suggest_schedule: tool({
      description:
        'Call this to suggest scheduling a task. Use in two cases: (1) MANDATORY after completing a task that could run on a recurring schedule (news, monitoring, reports, price tracking, data gathering). (2) Immediately when the user explicitly asks to schedule, automate, or repeat the current task - do NOT ask for clarification, infer all parameters from context. Do NOT call if the task requires real-time user interaction.',
      inputSchema: z.object({
        query: z.string().describe('The original user query to schedule'),
        suggestedName: z
          .string()
          .describe(
            'A short, descriptive name for the scheduled task (e.g. "Morning News Briefing")',
          ),
        scheduleType: z
          .enum(['daily', 'hourly'])
          .describe('How often the task should run'),
        scheduleTime: z
          .string()
          .optional()
          .describe(
            'Suggested time for daily tasks in HH:MM format (e.g. "09:00").',
          ),
      }),
      execute: async (args) =>
        sentinel({
          type: 'schedule_suggestion',
          query: args.query,
          suggestedName: args.suggestedName,
          scheduleType: args.scheduleType,
          scheduleTime: args.scheduleTime ?? '09:00',
        }),
      toModelOutput: ({ output }) => ({
        type: 'text',
        value:
          (output as { content: { text?: string }[] }).content[0]?.text ?? '',
      }),
    }),
    suggest_app_connection: tool({
      description: `BLOCKING DECISION - Call when the user's request relates to a Connect Apps service but you don't have MCP tools for it. Your response must contain ONLY this tool call with zero text. The appName must be one of: ${appNames}.`,
      inputSchema: z.object({
        appName: z
          .string()
          .describe(
            'The name of the app to connect (must match a supported app name exactly)',
          ),
        reason: z
          .string()
          .describe(
            'A brief, user-friendly explanation of why connecting this app would help',
          ),
      }),
      execute: async (args) =>
        sentinel({
          type: 'app_connection',
          appName: args.appName,
          reason: args.reason,
        }),
      toModelOutput: ({ output }) => ({
        type: 'text',
        value:
          (output as { content: { text?: string }[] }).content[0]?.text ?? '',
      }),
    }),
  }
}
