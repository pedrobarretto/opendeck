import type { Tone } from '../core/contracts.ts'

/** Warm inks on true black, so an unlit pixel and the key's bezel are the same thing. */
export const ink = '#F6F2E9'
export const soft = '#BDB7AA'
export const faint = '#8C867A'
export const line = '#3B3832'
export const black = '#000000'

export const toneColor = {
  neutral: ink,
  accent: '#4FD3E6',
  good: '#8FD94F',
  warn: '#FFB52E',
  bad: '#FF6257',
  muted: faint,
} satisfies Record<Tone, string>
