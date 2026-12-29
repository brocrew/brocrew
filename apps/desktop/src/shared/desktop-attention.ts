export const OPEN_DESKTOP_ATTENTION = 'desktop-attention:open'
export const CLAIM_DESKTOP_REMINDER = 'desktop-attention:claim-reminder'

export type DesktopAttentionTarget =
  | {
      readonly kind: 'question' | 'approval' | 'todo' | 'server' | 'instruction'
      readonly conversation: string
      readonly id: string
    }
  | {
      readonly kind: 'reminder'
      readonly conversation: string
      readonly id: string
      readonly dueAt: number
    }

export interface DesktopAttentionItem {
  readonly kind: DesktopAttentionTarget['kind']
  readonly title: string
  readonly agent: string
}

export function desktopAttentionKey(target: DesktopAttentionTarget): string {
  return JSON.stringify([
    target.conversation,
    target.id,
    target.kind === 'reminder' ? target.dueAt : null,
  ])
}
