import { mixOklab, mixSrgb, scaleChroma, type Rgba } from '../../src/shared/themes/colour'

/** The reference calculation for colours the browser paints from theme CSS. */
export interface ZoneSeeds {
  readonly ink: Rgba
  readonly paper: Rgba
  readonly accent: Rgba
  readonly page: number
  readonly line: number
  readonly tint: number
  readonly shadow: number
  readonly shadowColour?: Rgba
}

type Source = 'ink' | 'paper' | 'accent' | 'shadow' | 'transparent'
type Amount =
  | { readonly fixed: number }
  | {
      readonly of: 'page' | 'line' | 'tint' | 'shadow'
      readonly times: number
      readonly plus?: number
    }

interface Derivation {
  readonly a: Source
  readonly amount: Amount
  readonly b: Source
  readonly space: 'oklab' | 'srgb'
}

const oklab = (a: Source, amount: Amount, b: Source): Derivation => ({
  a,
  amount,
  b,
  space: 'oklab',
})
const srgb = (a: Source, amount: Amount, b: Source): Derivation => ({ a, amount, b, space: 'srgb' })
const fixed = (n: number): Amount => ({ fixed: n })
const of = (k: 'page' | 'line' | 'tint' | 'shadow', times = 1, plus = 0): Amount => ({
  of: k,
  times,
  plus,
})

export const DERIVATION = {
  'paper-bg': oklab('ink', of('page'), 'paper'),
  'drawer-bg': oklab('ink', of('page', 1, 2), 'paper'),
  panel: oklab('ink', fixed(0), 'paper'),
  'panel-2': oklab('ink', fixed(3), 'paper'),
  'panel-3': oklab('ink', fixed(9), 'paper'),
  line: oklab('ink', of('line'), 'paper'),
  'line-strong': oklab('ink', of('line', 1.7), 'paper'),
  text: oklab('ink', fixed(100), 'paper'),
  'text-soft': oklab('ink', fixed(85), 'paper'),
  muted: oklab('ink', fixed(76), 'paper'),
  faint: oklab('ink', fixed(72), 'paper'),
  'accent-text': oklab('accent', fixed(80), 'ink'),
  'accent-fill': oklab('accent', of('tint'), 'paper'),
  'accent-fill-weak': oklab('accent', of('tint', 0.7), 'paper'),
  'accent-fill-strong': oklab('accent', of('tint', 1.6), 'paper'),
  'accent-border': oklab('accent', of('tint', 3.5), 'paper'),
  'accent-border-weak': oklab('accent', of('tint', 2.2), 'paper'),
  'focus-ring-color': oklab('accent', fixed(100), 'paper'),
  'selection-bg': srgb('accent', fixed(22), 'transparent'),
  'accent-glow': srgb('accent', fixed(14), 'transparent'),
  'accent-glow-weak': srgb('accent', fixed(10), 'transparent'),
  'shadow-card-near': srgb('shadow', of('shadow', 1.1), 'transparent'),
  'shadow-card-far': srgb('shadow', of('shadow'), 'transparent'),
  'shadow-menu': srgb('shadow', of('shadow', 1.5), 'transparent'),
  'shadow-dialog': srgb('shadow', of('shadow', 2.2), 'transparent'),
} as const satisfies Record<string, Derivation>

type DerivedName = keyof typeof DERIVATION
type DerivedZone = Readonly<Record<DerivedName, Rgba>>

const TRANSPARENT: Rgba = { r: 0, g: 0, b: 0, a: 0 }

function amountOf(amount: Amount, seeds: ZoneSeeds): number {
  if ('fixed' in amount) return amount.fixed
  return seeds[amount.of] * amount.times + (amount.plus ?? 0)
}

export function deriveZone(seeds: ZoneSeeds): DerivedZone {
  const source = (s: Source): Rgba =>
    s === 'transparent'
      ? TRANSPARENT
      : s === 'shadow'
        ? (seeds.shadowColour ?? seeds.ink)
        : seeds[s]
  const out = {} as Record<DerivedName, Rgba>
  for (const [name, d] of Object.entries(DERIVATION) as [DerivedName, Derivation][]) {
    const p = amountOf(d.amount, seeds)
    out[name] =
      d.space === 'oklab'
        ? mixOklab(source(d.a), p, source(d.b))
        : mixSrgb(source(d.a), p, source(d.b))
  }
  return out
}

const FRAME_STATUS = { mix: 40, chroma: 2.5 } as const

export function frameStatus(status: Rgba, frameInk: Rgba): Rgba {
  return scaleChroma(mixOklab(status, FRAME_STATUS.mix, frameInk), FRAME_STATUS.chroma)
}
