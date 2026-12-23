export type LinkKind = 'conversation' | 'agent' | 'piece'

export interface LinkResolution {
  /** `none`: a work label that nothing holds. `unavailable`: the lookup did not give an answer. */
  readonly state: 'available' | 'archived' | 'deleted' | 'unavailable' | 'none'
  readonly kind: LinkKind
  readonly title: string | null
  readonly status: string | null
  readonly opens: { readonly sessionId: string } | { readonly identityId: string } | null
}

export type LinkTarget =
  | { readonly kind: LinkKind; readonly id: string }
  | { readonly kind: 'piece'; readonly label: string }

export const LINK_TARGET_LIMIT = 4096

export const A_LABEL = /^W[1-9]\d*(?:\.[1-9]\d*)*$/

export function linkKindOf(target: string): LinkKind {
  const scheme = /^brocrew:\/\/(conversation|agent|piece)\//.exec(target)
  return scheme === null ? 'conversation' : (scheme[1] as LinkKind)
}

export function parseLinkTarget(target: string): LinkTarget | null {
  if (target.length === 0 || target.length > LINK_TARGET_LIMIT) return null
  if (A_LABEL.test(target)) return { kind: 'piece', label: target }
  const match = /^brocrew:\/\/(conversation|agent|piece)\/([^/?#]+)$/.exec(target)
  if (match === null) return null
  try {
    const id = decodeURIComponent(match[2]!)
    if (id.length === 0 || id.length > 512 || id.includes('/') || id.includes('\\')) return null
    for (let at = 0; at < id.length; at++) {
      const point = id.charCodeAt(at)
      if (point < 32 || point === 127) return null
    }
    // An agent that writes a label where the id belongs ([W1.2 · title](brocrew://conversation/W1.2))
    // means the same as the label written alone; no conversation or piece id looks like one.
    if (match[1] !== 'agent' && A_LABEL.test(id)) return { kind: 'piece', label: id }
    return { kind: match[1] as LinkKind, id }
  } catch {
    return null
  }
}

export function unavailableLink(kind: LinkKind = 'conversation'): LinkResolution {
  return { state: 'unavailable', kind, title: null, status: null, opens: null }
}

export function deletedLink(kind: LinkKind): LinkResolution {
  return { state: 'deleted', kind, title: null, status: null, opens: null }
}

export function noOwnerLink(): LinkResolution {
  return { state: 'none', kind: 'piece', title: null, status: null, opens: null }
}
