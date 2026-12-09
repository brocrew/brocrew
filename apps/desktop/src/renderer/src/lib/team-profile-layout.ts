export type LayoutCommand =
  | {
      type: 'init'
      generation: number
      nodes: { x: number; y: number; radius: number }[]
      links: { source: number; target: number; weight: number }[]
      distance: number
      repulsion: number
      messages: boolean
      running: boolean
      alpha: 0.5 | 0.85
    }
  | { type: 'run' | 'pause' | 'ack'; generation: number }
  | { type: 'pin'; generation: number; index: number; x: number; y: number; held: boolean }
export type LayoutReply =
  | { type: 'positions'; generation: number; positions: Float64Array }
  | { type: 'paused'; generation: number }
