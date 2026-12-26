import { entry } from '../core/instance.ts'
import { agents, quota } from './ai/index.ts'
import { external } from './external.ts'
import { meeting } from './meeting/index.ts'
import { metric } from './metric.ts'
import { note } from './note.ts'
import { shortcut } from './shortcut.ts'
import { stopwatch, toggl } from './time/index.ts'

export const registry = [entry(agents), entry(quota), entry(meeting), entry(note), entry(stopwatch), entry(toggl), entry(metric), entry(shortcut), entry(external)]
