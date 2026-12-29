import { afterEach, describe, expect, it } from 'vitest'
import CanonicalDocumentViewer from '../../src/renderer/src/components/CanonicalDocumentViewer.vue'
import type { ResourceDrawing, ResourceReading } from '../../src/shared/runtime-ipc'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

const FILE = {
  ok: true,
  resourceId: 'res_example',
  name: 'example',
  path: '/fictional/example',
  bytes: 10,
} as const

describe('a file viewer in a panel', () => {
  it.each(['markdown', 'image', 'pdf', 'file'] as const)(
    'fits a 340 × 240 panel for %s',
    (form) => {
      const result: ResourceReading = {
        ...FILE,
        form,
        text: form === 'markdown' ? '# Notes' : null,
      }
      let drawing: ResourceDrawing | undefined
      if (form === 'image' || form === 'pdf') {
        const [drawnAs, source] =
          form === 'image'
            ? ([
                'image/svg+xml',
                '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"/>',
              ] as const)
            : (['application/pdf', '%PDF-1.4\n%%EOF\n'] as const)
        drawing = {
          ...FILE,
          drawnAs,
          bytes: Uint8Array.from(new TextEncoder().encode(source)),
        }
      }
      const view = mount(
        CanonicalDocumentViewer,
        { result, drawing, fillContainer: true },
        { width: 340, height: 240 },
      )
      const frame = view.q('canonical-document-viewer').getBoundingClientRect()
      expect(frame.width).toBe(340)
      expect(frame.height).toBe(240)
      expect(view.all('overlay-host')).toHaveLength(0)
      if (form === 'pdf') {
        const pdf = view.q('kept-file-pdf').getBoundingClientRect()
        expect(pdf.left).toBeGreaterThanOrEqual(frame.left)
        expect(pdf.right).toBeLessThanOrEqual(frame.right)
        expect(pdf.height).toBeGreaterThan(100)
        expect(pdf.bottom).toBeLessThanOrEqual(frame.bottom)
      }
    },
  )
})
