import { z } from 'zod'
import { defineWidget, iconNames, tones } from '../core/contracts.ts'

export const shortcut = defineWidget({
  type: 'shortcut',
  summary: 'A fixed key. Give the slot a tap, hold or double effect.',
  options: z.strictObject({
    label: z.string().optional(),
    value: z.string().optional(),
    detail: z.string().optional(),
    icon: z.enum(iconNames).default('app'),
    tone: z.enum(tones).default('neutral'),
  }),
  every: 86_400_000,
  load: async (options, io) => ({ state: 'ready', value: options, at: io.now() }),
  view: (_, { options }) => options,
})
