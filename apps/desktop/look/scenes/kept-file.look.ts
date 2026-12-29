import { defineComponent, h, ref } from 'vue'
import { expect } from 'vitest'
import CanonicalDocumentOverlay from '../../src/renderer/src/components/CanonicalDocumentOverlay.vue'
import type { ResourceDrawing, ResourceReading } from '../../src/shared/runtime-ipc'
import { boxOf, crop, scene } from '../capture'
import { wearTheme } from '../fixtures/themes'

const picture =
  '<svg xmlns="http://www.w3.org/2000/svg" width="920" height="680" viewBox="0 0 920 680"><rect width="920" height="680" fill="#135c69"/><circle cx="460" cy="340" r="210" fill="#f6bd60"/></svg>'
const pdfPage = '0.08 0.36 0.41 rg 0 0 400 300 re f\n'
const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 4 0 R >>',
  `<< /Length ${pdfPage.length} >>\nstream\n${pdfPage}endstream`,
]
let pdf = '%PDF-1.4\n'
const offsets = ['0000000000 65535 f \n']
for (const [index, object] of objects.entries()) {
  offsets.push(`${String(pdf.length).padStart(10, '0')} 00000 n \n`)
  pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
}
pdf += `xref\n0 ${offsets.length}\n${offsets.join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`

const files = [
  {
    form: 'markdown',
    name: 'notes.md',
    content: '# Field notes\n\nA clear morning by the harbour.',
    marker: 'canonical-document-name',
  },
  {
    form: 'image',
    name: 'chart.svg',
    content: picture,
    marker: 'kept-file-picture',
    drawnAs: 'image/svg+xml',
  },
  {
    form: 'pdf',
    name: 'chart.pdf',
    content: pdf,
    marker: 'kept-file-pdf',
    drawnAs: 'application/pdf',
  },
  { form: 'file', name: 'archive.bin', content: 'Archive', marker: 'canonical-document-not-drawn' },
] as const

scene('kept-file', async (stage) => {
  const overlay = ref<InstanceType<typeof CanonicalDocumentOverlay> | null>(null)
  const read = async (name: string): Promise<ResourceReading> => {
    const file = files.find((file) => file.name === name)
    if (!file) return { ok: false, reason: 'no-such-resource' }
    return {
      ok: true,
      resourceId: name,
      name,
      path: `/fictional/kept/${name}`,
      form: file.form,
      text: file.form === 'markdown' ? file.content : null,
      bytes: file.content.length,
    }
  }
  const draw = async (name: string): Promise<ResourceDrawing> => {
    const file = files.find((file) => file.name === name)
    if (!file || !('drawnAs' in file)) return { ok: false, reason: 'not-a-picture-or-pdf' }
    return {
      ok: true,
      resourceId: name,
      name,
      drawnAs: file.drawnAs,
      bytes: Uint8Array.from(new TextEncoder().encode(file.content)),
    }
  }
  const view = stage.mount(
    defineComponent(
      () => () =>
        h(CanonicalDocumentOverlay, {
          ref: overlay,
          read,
          draw,
          reveal: async () => ({ ok: true as const }),
        }),
    ),
    {},
  )
  for (const theme of ['defined', 'crew-night'] as const) {
    wearTheme(theme)
    for (const file of files) {
      await overlay.value!.open(file.name)
      await expect.poll(() => view.all(file.marker).length).toBe(1)
      if (file.form === 'image') await (view.q(file.marker) as HTMLImageElement).decode()
      await crop(`${theme}-${file.form}`, boxOf(view.q('overlay-host')))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await expect.poll(() => view.all('canonical-document-viewer').length).toBe(0)
    }
  }
})
