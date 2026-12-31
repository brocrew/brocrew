import MarkdownIt from 'markdown-it'
import { MAX_MESSAGE_PATH_LENGTH } from '../../../shared/runtime-ipc'
import { internalLinkStart } from './message-links'

/** Both presets render raw HTML as text. Link destinations are handled separately. */
const renderer = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
})

/** Preserve line breaks as chat settles. Disable fuzzy links so filenames stay text. */
const chatRenderer = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
  breaks: true,
})
chatRenderer.linkify.set({ fuzzyLink: false, fuzzyEmail: false })

const MEANS_NOTHING = new Set('@$%,;^{}(\'"/?')
const MEANS_SOMETHING_AT_LINE_START = new Set('#-+.>)=')

/** Keep Windows separators when CommonMark would erase them from plain text. */
function escapeChangesNothing(src: string, at: number, end: number): boolean {
  const next = src[at + 1] ?? ''
  if (MEANS_NOTHING.has(next)) return true
  if (MEANS_SOMETHING_AT_LINE_START.has(next)) {
    let before = at - 1
    while (before >= 0 && /[ \t\d]/.test(src[before]!)) before -= 1
    return before >= 0 && src[before] !== '\n'
  }
  const after = at + 2 < end ? src[at + 2] : ''
  if (next === '!') return after !== '['
  if (next === '~') return after !== '~'
  return false
}

/** Recognize a UNC server name without treating a following Markdown delimiter as part of it. */
function startsAShare(src: string, at: number, end: number): boolean {
  return (
    (at === 0 || !/[\p{L}\p{N}\\]/u.test(src[at - 1]!)) &&
    /^\\\\[\p{L}\p{N}._-]+\\/u.test(src.slice(at, Math.min(end, at + 260)))
  )
}

const ESCAPABLE = new Set('\\!"#$%&\'()*+,./:;<=>?@[]^_`{|}~-')

/** Marks removed escapes for the path finder while leaving the displayed text alone. */
export const REMOVED_BACKSLASH = '\uFDD0'

/** Emit the normal escape token so later Markdown rules still see an escape. */
chatRenderer.inline.ruler.before('escape', 'escape-only-what-it-changes', (state, silent) => {
  const { src, pos, posMax } = state
  if (src.charCodeAt(pos) !== 0x5c || pos + 1 >= posMax) return false
  const kept = startsAShare(src, pos, posMax) || escapeChangesNothing(src, pos, posMax)
  if (!kept && !(state.env?.asWritten === true && ESCAPABLE.has(src[pos + 1]!))) return false
  if (!silent) {
    const token = state.push('text_special', '', 0)
    token.content = kept ? src.slice(pos, pos + 2) : `${REMOVED_BACKSLASH}${src[pos + 1]}`
    token.markup = src.slice(pos, pos + 2)
    token.info = 'escape'
  }
  state.pos += 2
  return true
})

const inlineCode = chatRenderer.renderer.rules.code_inline!
chatRenderer.renderer.rules.code_inline = (tokens, index, options, env, self) => {
  const code = inlineCode(tokens, index, options, env, self)
  const next = tokens[index + 1]
  const punctuation = next?.type === 'text' ? /^[.,;:!?…]+(?=\s|$)/u.exec(next.content)?.[0] : null
  if (!punctuation || !next) return code
  next.content = next.content.slice(punctuation.length)
  return `<span class="md-code-punctuation">${code}${chatRenderer.utils.escapeHtml(punctuation)}</span>`
}

const A_TASK_BOX = /^\[([ xX])\][ \t]+/

/**
 * A checklist line's `[ ]` or `[x]` becomes a box that only shows the state. It runs before the
 * escapes are joined, so `\[x]` stays text.
 */
for (const md of [renderer, chatRenderer]) {
  md.core.ruler.after('inline', 'task-boxes', (state) => {
    state.tokens.forEach((block, index) => {
      const item = state.tokens[index - 2]
      const first = block.children?.[0]
      if (item?.type !== 'list_item_open' || first?.type !== 'text') return
      if (state.tokens[index - 1]?.type !== 'paragraph_open') return
      const written = A_TASK_BOX.exec(first.content)
      if (!written) return
      const box = new state.Token('task_box', '', 0)
      box.content = written[0]
      box.meta = { done: written[1] !== ' ' }
      first.content = first.content.slice(written[0].length)
      block.children!.unshift(box)
      item.attrJoin('class', 'md-task')
    })
  })
  // The written marks stay in the box, out of sight, so copied text still has them.
  md.renderer.rules.task_box = (tokens, index) => {
    const { content, meta } = tokens[index]!
    const tick = meta.done
      ? '<svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg>'
      : ''
    const box = `<span class="md-task-box" role="img" aria-label="${meta.done ? 'done' : 'not done'}">${tick}${content}</span>`
    return `<span class="md-task-marker">${box}</span>`
  }
}

/** Join punctuation escapes before linking bare labels, so file paths keep their meaning. */
chatRenderer.core.ruler.after('text_join', 'work-label-links', (state) => {
  for (const block of state.tokens) {
    if (!block.children) continue
    const children: typeof block.children = []
    let linked = false
    for (const token of block.children) {
      if (token.type === 'link_open') linked = true
      if (token.type !== 'text' || linked) {
        children.push(token)
      } else {
        const labels = /(?<![\w./\\-])W[1-9]\d*(?:\.[1-9]\d*)*(?![\w/\\-]|\.[\w/\\])/g
        let start = 0
        for (const hit of token.content.matchAll(labels)) {
          const text = new state.Token('text', '', 0)
          text.content = token.content.slice(start, hit.index)
          children.push(text)
          const open = new state.Token('link_open', 'a', 1)
          open.attrSet('href', hit[0])
          open.meta = { messageLink: true }
          const label = new state.Token('text', '', 0)
          label.content = hit[0]
          children.push(open, label, new state.Token('link_close', 'a', -1))
          start = hit.index + hit[0].length
        }
        const tail = new state.Token('text', '', 0)
        tail.content = token.content.slice(start)
        children.push(tail)
      }
      if (token.type === 'link_close') linked = false
    }
    block.children = children
  }
})

const A_WINDOWS_PATH = /^(?:[A-Za-z]:\\|\\\\)/
const LOCAL_LINK_ATTRIBUTE = 'data-local-path'
export const LOCAL_LINK_START = '<!--local-file:'
export const LOCAL_LINK_END = '<!--/local-file:'

export function isLocalLinkPath(path: string): boolean {
  return (
    path !== '' &&
    path.length <= MAX_MESSAGE_PATH_LENGTH &&
    !path.includes('\0') &&
    !path.startsWith('#') &&
    !path.startsWith('//') &&
    !path.startsWith('\\\\') &&
    (/^[A-Za-z]:[\\/]/.test(path) || !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(path))
  )
}

/** A Windows share (`\\server\share\…`): drawn like a local path, but never opened. */
export function isNetworkPath(path: string): boolean {
  return path.startsWith('\\\\') && path.length <= MAX_MESSAGE_PATH_LENGTH && !path.includes('\0')
}

function localLinkKey(path: string): string | null {
  try {
    return encodeURIComponent(path)
  } catch {
    return null
  }
}

function percentDecoded(path: string): string {
  try {
    const decoded = decodeURIComponent(path)
    return isLocalLinkPath(decoded) && !/[\p{Cc}\p{Cf}]/u.test(decoded) ? decoded : path
  } catch {
    return path
  }
}

for (const md of [renderer, chatRenderer]) {
  const parse = md.helpers.parseLinkDestination
  md.helpers.parseLinkDestination = (str, start, max) => {
    const result = parse(str, start, max)
    if (!result.ok) return result
    const angled = str.charCodeAt(start) === 0x3c
    const raw = str.slice(angled ? start + 1 : start, angled ? result.pos - 1 : result.pos)
    if (A_WINDOWS_PATH.test(raw)) return { ...result, str: raw }
    // Decode bare local destinations. Angle brackets preserve literal percent text.
    return !angled && isLocalLinkPath(result.str)
      ? { ...result, str: percentDecoded(result.str) }
      : result
  }
  // Preserve literal percent names in local paths.
  const normalize = md.normalizeLink
  md.normalizeLink = (url) =>
    isLocalLinkPath(url) || A_WINDOWS_PATH.test(url) ? url : normalize(url)

  md.core.ruler.after('linkify', 'local-file-links', (state) => {
    for (const block of state.tokens) {
      const links: Array<string | null> = []
      for (const token of block.children ?? []) {
        if (token.type === 'link_open') {
          const path = token.attrGet('href')?.trim() ?? ''
          const key = isLocalLinkPath(path) || isNetworkPath(path) ? localLinkKey(path) : null
          links.push(key)
          if (key !== null) {
            token.attrSet(LOCAL_LINK_ATTRIBUTE, path)
            token.meta = { ...token.meta, localFileKey: key }
          }
        } else if (token.type === 'link_close') {
          const key = links.pop()
          if (key != null) token.meta = { ...token.meta, localFileKey: key }
        }
      }
    }
  })
}

for (const md of [renderer, chatRenderer]) {
  md.renderer.rules.link_close = (tokens, index, options, env, self) => {
    if (env?.streaming) return '</span>'
    let open = index - 1
    while (open >= 0 && tokens[open]?.type !== 'link_open') open -= 1
    const href = tokens[open]?.attrGet('href')?.trim() ?? ''
    if (/^brocrew:/i.test(href) || tokens[open]?.meta?.messageLink === true) return '</button>'
    const closed = self.renderToken(tokens, index, options)
    const localKey = tokens[index]?.meta?.localFileKey
    return typeof localKey === 'string' ? `${closed}${LOCAL_LINK_END}${localKey}-->` : closed
  }

  md.renderer.rules.link_open = (tokens, index, options, env, self) => {
    if (env?.streaming) return '<span>'
    const token = tokens[index]
    const href = token?.attrGet('href')?.trim() ?? ''
    if (/^brocrew:/i.test(href) || token?.meta?.messageLink === true) {
      return internalLinkStart(href, md.utils.escapeHtml)
    }
    // Preserve the author’s explicit tooltip.
    if (token && href !== '' && token.attrGet('title') === null) token.attrSet('title', href)
    const localKey = token?.meta?.localFileKey
    // A local path is never a link: the window draws its own Copy and Open beside it.
    if (token && (href.startsWith('\\\\') || typeof localKey === 'string')) {
      if (href.startsWith('\\\\')) token.attrSet('title', href)
      token.attrs?.splice(token.attrIndex('href'), 1)
    }
    const opened = self.renderToken(tokens, index, options)
    return typeof localKey === 'string' ? `${LOCAL_LINK_START}${localKey}-->${opened}` : opened
  }
}

export function renderMarkdown(source: string): string {
  return renderer.render(source)
}

export function renderChatMarkdown(source: string, lead?: string, streaming = false): string {
  return withLead(chatRenderer.render(source, { streaming }), lead)
}

/** Preserve escape positions so the path finder can recover the original spelling. */
export function renderChatMarkdownAsWritten(source: string, lead?: string): string {
  if (source.includes(REMOVED_BACKSLASH)) return renderChatMarkdown(source, lead)
  return withLead(chatRenderer.render(source, { streaming: false, asWritten: true }), lead)
}

function withLead(html: string, lead: string | undefined): string {
  if (!lead) return html
  const label = `<span class="md-lead">${chatRenderer.utils.escapeHtml(lead)}</span>`
  if (!html.startsWith('<p>')) return `<p>${label}</p>\n${html}`
  const words = html.slice(3).replace('</p>', '</span></p>')
  return `<p>${label} <span dir="auto">${words}`
}

function plainChatWords(source: string): string {
  const words: string[] = []
  const walk = (tokens: ReturnType<typeof chatRenderer.parse>): void => {
    for (const token of tokens) {
      if (token.children) walk(token.children)
      else if (
        token.type === 'text' ||
        token.type === 'task_box' ||
        token.type === 'code_inline' ||
        token.type === 'fence' ||
        token.type === 'code_block'
      )
        words.push(token.content)
      else if (token.type === 'softbreak' || token.type === 'hardbreak' || token.block)
        words.push(' ')
    }
  }
  walk(chatRenderer.parse(source, {}))
  return words.join('').replace(/\s+/g, ' ').trim()
}

/** What a voice reads of a text, by paragraph: code blocks, tables and pictures are left out. */
export function spokenParagraphs(source: string): string[] {
  const said: string[] = []
  let words = ''
  let table = false
  const walk = (tokens: ReturnType<typeof chatRenderer.parse>): void => {
    for (const { type, content, children } of tokens) {
      if (type === 'table_open' || type === 'table_close') table = type === 'table_open'
      if (table) continue
      if (type === 'inline') {
        walk(children ?? [])
        said.push(words)
        words = ''
      } else if (type === 'text' || type === 'code_inline') words += content
      else if (type === 'softbreak' || type === 'hardbreak') words += ' '
    }
  }
  walk(chatRenderer.parse(source, {}))
  return said
    .map((one) => one.replace(/\s+/g, ' ').trim())
    .filter((one) => /[\p{L}\p{N}]/u.test(one))
}

export function hasChatWords(source: string): boolean {
  return plainChatWords(source).length > 0
}

export function plainChatPreview(source: string): string {
  return plainChatWords(source.slice(0, 2048)).slice(0, 160)
}
