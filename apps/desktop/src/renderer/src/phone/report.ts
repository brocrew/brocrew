import '../assets/checklist.css'
import { CHECK_MARK } from '../lib/check-mark'
import { renderMarkdown } from '../lib/markdown'

const symbol = `<symbol id="i-check" viewBox="0 0 24 24"><path d="${CHECK_MARK}"/></symbol>`
// The Markdown file this page came with. Raw HTML in it is shown as text, never run.
const report = renderMarkdown(document.querySelector('pre')!.textContent)
document.body.innerHTML = `<svg hidden>${symbol}</svg>${report}`
