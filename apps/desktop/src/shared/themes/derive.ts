export const DEFAULT_SEEDS = {
  frame: { ink: '#e3e8f4', paper: '#182135', accent: '#a7b7ff' },
  content: { ink: '#1b2238', paper: '#ffffff', accent: '#4f46e5' },
  page: 7,
  line: 16,
  tint: 10,
  shadow: 9,
} as const

export const TYPE_FLOOR = 12

export const TYPE_DEFAULTS = { base: 14, ratio: 1.26 } as const

const TYPE_STEPS = {
  caption: -0.5,
  small: -0.25,
  body: 0,
  reading: 0.25,
  heading: 1,
  title: 2,
  display: 3,
} as const

export type TypeRole = keyof typeof TYPE_STEPS

export function typeSizes(base: number, ratio: number): Record<TypeRole, number> {
  const out = {} as Record<TypeRole, number>
  for (const [role, power] of Object.entries(TYPE_STEPS) as [TypeRole, number][]) {
    out[role] = power === 0 ? base : Math.round(base * ratio ** power)
  }
  return out
}
