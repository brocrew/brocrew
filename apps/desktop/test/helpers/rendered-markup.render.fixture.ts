import { expect } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { ssrApp } from './ssr-app.render.fixture'

/** Server-renders a component with these props to its markup. */
export function render(component: unknown, props: Record<string, unknown>): Promise<string> {
  return renderToString(ssrApp({ render: () => h(component as never, props) }))
}

/** What a person reads: the markup without the comments the templates carry. */
export function shown(markup: string): string {
  return markup.replace(/<!--[\s\S]*?-->/g, '')
}

/** The text with its HTML entities turned back into characters. */
export function decode(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

/** The text escaped for use inside a regular expression. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Permission controls from the shared card, in their rendered order. */
export function permissionAnswers(markup: string) {
  const html = shown(markup)
  const words = (fragment: string): string =>
    decode(fragment.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
  return [
    ...html.matchAll(
      /<button\b([^>]*data-permission-decision="([^"]+)"[^>]*)>([\s\S]*?)<\/button>/g,
    ),
  ].map(([, attributes, outcome, body]) => {
    const describedBy = /aria-describedby="([^"]+)"/.exec(attributes!)?.[1]
    const warning =
      describedBy &&
      new RegExp(`<p[^>]*id="${escapeRegExp(describedBy)}"[^>]*>([\\s\\S]*?)</p>`).exec(html)?.[1]
    return {
      outcome: outcome!,
      word: words(/<strong[^>]*>([\s\S]*?)<\/strong>/.exec(body!)![1]!),
      says: words(/<small[^>]*>([\s\S]*?)<\/small>/.exec(body!)![1]!),
      warns: warning ? words(warning) : null,
      attributes: attributes!,
    }
  })
}

/** The `title` of every element with this `data-cy`, decoded; `[]` when none is drawn. */
export const titlesOf = (markup: string, cy: string): string[] =>
  [...shown(markup).matchAll(new RegExp(`<[a-z]+\\b[^>]*data-cy="${escapeRegExp(cy)}"[^>]*>`, 'g'))]
    .map((tag) => /\btitle="([^"]*)"/.exec(tag[0])?.[1])
    .filter((title): title is string => title !== undefined)
    .map(decode)

/** How many times an element with this `data-cy` is drawn. */
export const count = (markup: string, cy: string): number =>
  shown(markup).split(`data-cy="${cy}"`).length - 1

/**
 * The composer foot's own markup, comments gone, where the key hint's `<strong>` can be read. The
 * component's scoped-style attribute (`data-v-…`) is dropped from every tag, so a hint reads as
 * `<strong>Esc</strong>` whatever the build hashes it to.
 */
export function footMarkupOf(html: string): string {
  const body = /<p[^>]*data-cy="composer-hint"[^>]*>([\s\S]*?)<\/p>/.exec(shown(html))?.[1]
  expect(body, 'no composer-hint was drawn').toBeDefined()
  return body!.replace(/ data-v-[\w-]+(="[^"]*")?/g, '')
}

/** The composer foot, as a person reads it: tags gone, whitespace collapsed. */
export const footOf = (html: string): string =>
  decode(footMarkupOf(html).replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim()
