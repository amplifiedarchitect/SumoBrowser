/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Requests on a person's own ChatGPT plan, the way OpenAI takes them from an
 * open-source app (developers.openai.com/siwc/token-sharing-open-source,
 * "Models and inference" and "Preview limitations"): the public Responses API
 * with their sign-in as the key, always streamed, nothing stored, the tools in
 * a namespace, and without the fields that route refuses.
 */
import { EXTERNAL_URLS } from '@sumo/shared/constants/urls'

const RESPONSES_URL = `${EXTERNAL_URLS.OPENAI_API}/responses`

const REFUSED_FIELDS = [
  'background',
  'conversation',
  'max_output_tokens',
  'max_tool_calls',
  'metadata',
  'moderation',
  'multi_agent',
  'previous_response_id',
  'prompt',
  'prompt_cache_retention',
  'safety_identifier',
  'temperature',
  'top_logprobs',
  'top_p',
  'truncation',
  'user',
] as const

const TOOLS = {
  type: 'namespace',
  name: 'sumo',
  description: "The person's browser and the other tools Sumo gives you.",
}

type Json = Record<string, unknown>

export function createChatGptFetch() {
  return async (
    _input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const asked = JSON.parse(String(init?.body ?? '{}')) as Json
    const response = await fetch(RESPONSES_URL, {
      ...init,
      body: JSON.stringify(toPlanRequest(asked)),
    })
    // Only streams come back: one that was not asked for is read to its end.
    return asked.stream === true || !response.ok
      ? response
      : wholeResponse(response)
  }
}

export function toPlanRequest(asked: Json): Json {
  const body: Json = { ...asked, stream: true, store: false }
  for (const field of REFUSED_FIELDS) delete body[field]
  if (Array.isArray(body.input)) body.input = body.input.map(toPlanItem)
  if (Array.isArray(body.tools)) {
    const own = body.tools.filter(isOwnTool)
    const others = body.tools.filter((tool) => !isOwnTool(tool))
    body.tools = own.length ? [{ ...TOOLS, tools: own }, ...others] : others
  }
  return body
}

function toPlanItem(item: Json): Json {
  // Nothing is stored, so an item's id would point at nothing.
  const { id: _id, ...rest } = item
  if (rest.role === 'system') return { ...rest, role: 'developer' }
  if (rest.type === 'function_call' || rest.type === 'custom_tool_call') {
    return { ...rest, namespace: TOOLS.name }
  }
  return rest
}

function isOwnTool(tool: Json): boolean {
  return tool.type === 'function' || tool.type === 'custom'
}

/** The finished answer of a stream, as the same call without streaming gives it. */
async function wholeResponse(stream: Response): Promise<Response> {
  for (const line of (await stream.text()).split('\n')) {
    if (!line.startsWith('data:')) continue
    const data = line.slice('data:'.length).trim()
    if (!data.startsWith('{')) continue
    const event = JSON.parse(data) as { type?: string; response?: Json }
    if (
      event.type === 'response.completed' ||
      event.type === 'response.incomplete' ||
      event.type === 'response.failed'
    ) {
      return Response.json(event.response)
    }
  }
  throw new Error('ChatGPT ended its response early')
}
