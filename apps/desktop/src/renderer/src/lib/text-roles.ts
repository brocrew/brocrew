export type TextRole =
  /** A sentence a person reads. */
  | 'prose'
  /** What a thing IS — the scan target, and a control's own name. */
  | 'label'
  /** What a thing says: short and structured. */
  | 'value'
  /** Something ABOUT the thing rather than in it: a clock time, a queued change. */
  | 'meta'
  /** The name of a field or of a group of fields. */
  | 'field'

export const ROLE_SIZE: Record<TextRole, string> = {
  prose: '--text-base',
  label: '--text-sm',
  value: '--text-3xs',
  meta: '--text-5xs',
  field: '--text-6xs',
}

/** tokens.css sets the same --role-* values on :root; keep the two in step. */
export const ROLE_PROPERTIES: Readonly<Record<string, string>> = {
  '--role-prose': `var(${ROLE_SIZE.prose})`,
  '--role-label': `var(${ROLE_SIZE.label})`,
  '--role-value': `var(${ROLE_SIZE.value})`,
  '--role-meta': `var(${ROLE_SIZE.meta})`,
  '--role-field': `var(${ROLE_SIZE.field})`,
}

export interface SurfaceText {
  /** A CSS selector, relative to the surface's root, matching every element of this kind. */
  readonly selector: string
  readonly role: TextRole
  /** What this thing is — the sentence the role was chosen from. */
  readonly what: string
}

/** Text deliberately off the role scale, listed with a floor it must still clear. */
export interface OffScaleText {
  readonly selector: string
  /** Why no role in ROLE_SIZE names this size. */
  readonly why: string
  /** The role it must still be strictly larger than, so "off the scale" cannot mean "smaller". */
  readonly largerThan: TextRole
}
