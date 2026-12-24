/** A heading's name in a link, as GitHub makes it: "The plan!" is `the-plan`. */
function nameOf(heading: Element): string {
  return (heading.textContent ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replaceAll(' ', '-')
}

function wantedBy(link: Element): string {
  const name = (link.getAttribute('href') ?? '').slice(1)
  try {
    return decodeURIComponent(name).toLowerCase()
  } catch {
    return name.toLowerCase()
  }
}

/**
 * A press on a link to a heading (`#the-plan`) shows that heading of the same text. Without one it
 * does nothing. Either way the page stays: on the phone, `#` in its address is the code it scanned.
 * Answers whether the press was on such a link.
 */
export function headingLinkPressed(event: MouseEvent): boolean {
  const link =
    event.target instanceof Element ? event.target.closest('a[href=""], a[href^="#"]') : null
  if (link === null) return false
  event.preventDefault()
  const wanted = wantedBy(link)
  if (wanted === '') return true
  const text = link.closest('.md-chat, .md-doc')
  const seen = new Map<string, number>()
  for (const heading of text?.querySelectorAll('h1, h2, h3, h4, h5, h6') ?? []) {
    const name = nameOf(heading)
    const before = seen.get(name) ?? 0
    seen.set(name, before + 1)
    if ((before === 0 ? name : `${name}-${before}`) !== wanted) continue
    heading.scrollIntoView({ block: 'start' })
    break
  }
  return true
}
