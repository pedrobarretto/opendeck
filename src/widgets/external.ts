import { z } from 'zod'
import { effectSchema } from '../core/config.ts'
import { defineWidget, iconNames, notices, tones, type KeyView, type PageKey } from '../core/contracts.ts'
import { isExecError } from '../core/io.ts'
import { expandHome } from '../core/paths.ts'

const viewSchema = z.strictObject({
  label: z.string().max(60).optional(),
  value: z.string().max(40).optional(),
  detail: z.string().max(80).optional(),
  icon: z.enum(iconNames).optional(),
  tone: z.enum(tones).optional(),
  progress: z.number().min(0).max(1).optional(),
  spark: z.array(z.number().nullable()).max(200).optional(),
  badge: z.string().max(8).optional(),
  notice: z.enum(notices).optional(),
  live: z.boolean().optional(),
}) satisfies z.ZodType<KeyView>

const replySchema = z.strictObject({
  view: viewSchema,
  /** Shown when the widget's page opens. */
  page: z
    .array(z.strictObject({ view: viewSchema, tap: effectSchema.optional(), hold: effectSchema.optional(), double: effectSchema.optional() }))
    .max(60)
    .optional() satisfies z.ZodType<PageKey[] | undefined>,
})
export const externalReplyJsonSchema = () => z.toJSONSchema(replySchema)

const parseReply = (stdout: string) => {
  let json: unknown
  try {
    json = JSON.parse(stdout)
  } catch {
    throw new Error('Reply is not JSON')
  }
  const reply = replySchema.safeParse(json)
  if (!reply.success) throw new Error(`Bad reply: ${reply.error.issues[0]?.path.join('.')} ${reply.error.issues[0]?.message}`)
  return reply.data
}

const MISSING = 'ENOENT'

/**
 * Any program can be a widget. It is run as `command... view` and prints one
 * JSON reply. `{ "do": "run", "action": "send", "input": "x" }` runs it as
 * `command... action x`. This is how personal integrations stay outside the repository.
 */
export const external = defineWidget({
  type: 'external',
  summary: 'Draws what your own program prints as JSON. For integrations that stay outside this repository.',
  options: z.strictObject({
    command: z.array(z.string()).min(1).describe('Program and arguments, run without a shell. "~/" is expanded.'),
    everySeconds: z.number().min(1).max(86_400).default(60),
    timeoutSeconds: z.number().min(1).max(25).default(10),
    label: z.string().optional().describe('Shown until the first reply arrives, and with errors.'),
  }),
  every: (options) => options.everySeconds * 1000,
  load: async ({ command, timeoutSeconds }, io) => {
    const [file = '', ...args] = command.map(expandHome)
    try {
      const value = parseReply(await io.exec(file, [...args, 'view'], { timeoutMs: timeoutSeconds * 1000 }))
      return { state: 'ready', value, at: io.now() }
    } catch (error) {
      if (isExecError(error) && error.code === MISSING) return { state: 'unconfigured', hint: 'No program' }
      throw error
    }
  },
  view: (reading, { options }) => {
    const label = options.label ?? 'External'
    switch (reading.state) {
      case 'ready':
        return reading.value.view
      case 'stale':
        // The program's own notice (denied, error) says more than ours.
        return { ...reading.value.view, notice: reading.value.view.notice ?? 'stale' }
      case 'denied':
      case 'unconfigured':
        return { label, notice: reading.state, detail: reading.hint }
      case 'error':
        return { label, notice: 'error', detail: reading.message }
      default:
        return { label, notice: reading.state }
    }
  },
  page: (reading) => (reading.state === 'ready' || reading.state === 'stale' ? (reading.value.page ?? []) : []),
  gestures: { tap: { do: 'refresh' } },
  actions: {
    send: async ({ options: { command, timeoutSeconds }, io, input }) => {
      if (!input) throw new Error('send needs an input')
      const [file = '', ...args] = command.map(expandHome)
      await io.exec(file, [...args, 'action', input], { timeoutMs: timeoutSeconds * 1000 })
    },
  },
})
