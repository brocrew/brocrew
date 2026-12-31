import { afterEach, expect, it } from 'vitest'
import AssistantMessage from '../../src/renderer/src/components/AssistantMessage.vue'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

it('measures the box and words in each row of an Arabic-first checklist', () => {
  const view = mount(AssistantMessage, {
    item: {
      kind: 'assistant',
      id: 'fictional-checklist',
      at: 1,
      text: '- [x] راجع الملف.\n- [ ] Lire le plan.',
      streaming: false,
    },
  }, { width: 390, height: 640 })
  const rows = [...view.host.querySelectorAll<HTMLLIElement>('.md-chat li')]
  expect(rows).toHaveLength(2)
  const measured = rows.map((row) => {
    const box = row.querySelector('.md-task-box')!
    const text = [...row.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())!
    const range = document.createRange()
    range.selectNode(text)
    const glyph = box.getBoundingClientRect()
    const words = range.getBoundingClientRect()
    return {
      text: text.textContent,
      direction: getComputedStyle(row).direction,
      box: [glyph.left, glyph.right],
      words: [words.left, words.right],
      overlap: Math.min(glyph.right, words.right) - Math.max(glyph.left, words.left),
    }
  })
  console.log('CHECKLIST_GEOMETRY', JSON.stringify(measured))
  expect(measured[0]!.overlap).toBeLessThanOrEqual(0)
  expect(measured[1]!.overlap).toBeLessThanOrEqual(0)
})
