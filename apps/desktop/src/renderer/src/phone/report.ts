import { renderMarkdown } from '../lib/markdown'

// The Markdown file this page came with. Raw HTML in it is shown as text, never run.
document.body.innerHTML = renderMarkdown(document.querySelector('pre')!.textContent)
