import { z } from 'zod'
import { iconNames, type Effect } from './contracts.ts'
import { parseHotkey } from './hotkey.ts'

export const effectSchema = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('none') }),
  z.strictObject({ do: z.literal('open'), target: z.string().min(1) }),
  z.strictObject({
    do: z.literal('hotkey'),
    keys: z.string().refine((keys) => parseHotkey(keys) !== undefined, 'Unknown shortcut. Write it like "option+m" or "command+shift+f5".'),
    app: z.string().regex(/^[A-Za-z0-9.-]+$/, 'Use a bundle id such as com.example.app.').optional(),
  }),
  z.strictObject({ do: z.literal('page'), keep: z.boolean().optional() }),
  z.strictObject({ do: z.literal('slots'), slots: z.array(z.string()).min(1) }),
  z.strictObject({ do: z.literal('back') }),
  z.strictObject({ do: z.literal('refresh') }),
  z.strictObject({ do: z.literal('run'), action: z.string().min(1), input: z.string().optional(), next: z.enum(['page', 'back']).optional() }),
]) satisfies z.ZodType<Effect>

export const slotSchema = z.strictObject({
  widget: z.string().min(1).describe('Widget type. `opendeck widgets` lists them.'),
  options: z.record(z.string(), z.unknown()).default({}),
  label: z.string().optional().describe('Replaces the label the widget would show.'),
  icon: z.enum(iconNames).optional(),
  tap: effectSchema.optional(),
  hold: effectSchema.optional(),
  double: effectSchema.optional(),
})

export type Slot = z.output<typeof slotSchema>

const deckKeySchema = z.union([
  z.strictObject({ slot: z.string() }),
  z.strictObject({ native: z.string() }),
  z.null(),
])

const configSchema = z.strictObject({
  $schema: z.string().optional(),
  version: z.literal(1),
  holdMs: z.number().int().min(200).max(3000).default(500),
  doubleMs: z.number().int().min(150).max(1000).default(280),
  /** A detail page returns home after this long without a press. */
  idleSeconds: z.number().int().min(5).max(3600).default(45),
  slots: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'Use lowercase letters, digits and dashes.'), z.unknown()).default({}),
  /** 15 keys, row by row from the top left. Used by preview and by `opendeck profile`; the host app keeps the real layout. */
  deck: z.array(deckKeySchema).max(15).optional(),
})

export const configJsonSchema = () =>
  z.toJSONSchema(configSchema.extend({ slots: z.record(z.string(), slotSchema) }), { io: 'input', unrepresentable: 'any' })

export type SlotEntry = { ok: true; slot: Slot } | { ok: false; problem: string }
export type Config = Omit<z.output<typeof configSchema>, 'slots' | '$schema'> & { slots: Record<string, SlotEntry> }
export type ParsedConfig = { ok: true; config: Config; problems: string[] } | { ok: false; problems: string[] }

export const describeIssues = (error: z.ZodError, prefix = '') =>
  error.issues.map((issue) => `${[prefix, ...issue.path.map(String)].filter(Boolean).join('.') || 'config'}: ${issue.message}`)

const parseJson = (text: string): { ok: true; value: unknown } | { ok: false; problem: string } => {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (error) {
    // The message goes to the log, and the parser's own text quotes the file. The line is enough to find it.
    const position = error instanceof Error ? /position (\d+)/.exec(error.message)?.[1] : undefined
    const line = position === undefined ? '' : ` near line ${text.slice(0, Number(position)).split('\n').length}`
    return { ok: false, problem: `config: not valid JSON${line}` }
  }
}

/** One broken slot is reported on its own key and never takes the others down. */
export const parseConfig = (text: string): ParsedConfig => {
  const json = parseJson(text)
  if (!json.ok) return { ok: false, problems: [json.problem] }
  const parsed = configSchema.safeParse(json.value)
  if (!parsed.success) return { ok: false, problems: describeIssues(parsed.error) }

  const { slots: rawSlots, $schema: _, ...rest } = parsed.data
  const problems: string[] = []
  const slots = Object.fromEntries(
    Object.entries(rawSlots).map(([id, raw]): [string, SlotEntry] => {
      const slot = slotSchema.safeParse(raw)
      if (slot.success) return [id, { ok: true, slot: slot.data }]
      const found = describeIssues(slot.error, `slots.${id}`)
      problems.push(...found)
      return [id, { ok: false, problem: found[0] ?? `slots.${id}: invalid` }]
    }),
  )
  for (const key of rest.deck ?? []) {
    if (key && 'slot' in key && !slots[key.slot]) problems.push(`deck: slot "${key.slot}" is not defined in slots`)
  }
  for (const [id, item] of Object.entries(slots)) {
    if (!item.ok) continue
    for (const effect of [item.slot.tap, item.slot.hold, item.slot.double]) {
      if (effect?.do !== 'slots') continue
      for (const other of effect.slots) if (!slots[other]) problems.push(`slots.${id}: slot "${other}" is not defined in slots`)
    }
  }
  return { ok: true, config: { ...rest, slots }, problems }
}

export const emptyConfig: Config = { version: 1, holdMs: 500, doubleMs: 280, idleSeconds: 45, slots: {} }
