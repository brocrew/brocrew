import { renderMarkdown } from '../lib/markdown'

// The Markdown file this page came with. Raw HTML in it is shown as text, never run.
const written = document.querySelector('pre')!
written.outerHTML = renderMarkdown(written.textContent)
