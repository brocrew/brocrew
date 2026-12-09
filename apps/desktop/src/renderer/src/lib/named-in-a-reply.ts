/**
 * Walks rendered HTML, not Markdown source, so a caller's `mark` adds markup after
 * markdown-it has escaped the text. What counts as a name is the caller's MarkPlan.
 */

/**
 * `code` is walked: an inline code span signals a name. `button` is skipped because
 * markdown rendering and earlier walks write controls.
 */
const LEAVE_ALONE: ReadonlySet<string> = new Set(['pre', 'a', 'button'])

/** Entities match whole so a name such as `amp` cannot match inside `&amp;`. */
const AN_ENTITY = /&(?:[a-zA-Z][a-zA-Z0-9]*|#\d+|#[xX][0-9a-fA-F]+);/g

export function literal(source: string): string {
  return source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Not safe in a single-quoted attribute: ' is left as is. */
export function escaped(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Structural, not `instanceof Element`: Element is undefined in node tests. */
interface CanBeAskedForAnAncestor {
  closest(selector: string): { getAttribute(name: string): string | null } | null
}

/**
 * `closest`, so a click on an element inside the marked one (e.g. an svg icon) still works.
 * @param attribute the data attribute a caller's own {@link MarkPlan.mark} wrote.
 */
export function markedValueAt(target: unknown, attribute: string): string | null {
  const asked = target as Partial<CanBeAskedForAnAncestor> | null | undefined
  if (asked === null || asked === undefined || typeof asked.closest !== 'function') return null
  return asked.closest(`[${attribute}]`)?.getAttribute(attribute) ?? null
}

export interface MarkPlan {
  /** Must carry `g`: it is stepped with `exec`, and without it the loop would not advance. */
  readonly pattern: RegExp
  /**
   * Tested against the character before and after a hit. Must not carry `g`, or `test`
   * would keep lastIndex between calls.
   */
  readonly boundary: RegExp
  /** Inserted as is, so the caller escapes. */
  mark(found: string): string
}

/** Expects rendered HTML: any `<` in text is read as the start of a tag. */
export function markNamesIn(html: string, plan: MarkPlan): string {
  let out = ''
  let index = 0
  let quiet = 0
  while (index < html.length) {
    const open = html.indexOf('<', index)
    const text = open === -1 ? html.slice(index) : html.slice(index, open)
    out += quiet > 0 ? text : mark(text, plan.pattern, plan)
    if (open === -1) break
    const close = html.indexOf('>', open)
    if (close === -1) {
      out += html.slice(open)
      break
    }
    const tag = html.slice(open, close + 1)
    out += tag
    const name = /^<\/?\s*([a-zA-Z][a-zA-Z0-9]*)/.exec(tag)?.[1]?.toLowerCase()
    if (name !== undefined && !tag.endsWith('/>')) {
      // A count, not a flag, so when these elements nest, text after an inner close tag stays
      // quiet.
      const step = tag.startsWith('</') ? -1 : 1
      if (LEAVE_ALONE.has(name)) quiet = Math.max(0, quiet + step)
    }
    index = close + 1
  }
  return out
}

function mark(text: string, pattern: RegExp, plan: MarkPlan): string {
  AN_ENTITY.lastIndex = 0
  let out = ''
  let at = 0
  for (let found = AN_ENTITY.exec(text); found !== null; found = AN_ENTITY.exec(text)) {
    out += markPlain(text.slice(at, found.index), pattern, plan) + found[0]
    at = found.index + found[0].length
  }
  return out + markPlain(text.slice(at), pattern, plan)
}

/** `pattern` is shared across runs and calls, so its lastIndex is reset rather than trusted. */
function markPlain(text: string, pattern: RegExp, plan: MarkPlan): string {
  pattern.lastIndex = 0
  let out = ''
  let last = 0
  for (let hit = pattern.exec(text); hit !== null; hit = pattern.exec(text)) {
    const start = hit.index
    const end = start + hit[0].length
    const before = start === 0 ? '' : (text[start - 1] ?? '')
    const after = end >= text.length ? '' : (text[end] ?? '')
    if (plan.boundary.test(before) || plan.boundary.test(after)) continue
    out += text.slice(last, start) + plan.mark(hit[0])
    last = end
  }
  return out + text.slice(last)
}
