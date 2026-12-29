import { nextTick } from 'vue'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import SessionFiles from '../../src/renderer/src/components/SessionFiles.vue'
import type { PanelAsset } from '../../src/renderer/src/lib/session-panel'
import { applyEvent, createTranscript } from '../../src/renderer/src/lib/transcript'

import { mount, paneProps, record, unmountAll, visible } from './harness'

/**
 * # ⚑ The agent card draws the images its agent made
 *
 * The Images section counts its files and draws one tile per file, with picture, filename,
 * file kind, and a press that opens it.
 *
 * ⛔ The controls: a picture whose file will not load draws the image mark rather than a broken
 * one, and a conversation that made nothing draws no Images at all.
 *
 * ⚑ **UI-002 (`07-where-resources-show` §2)** — the section was *Resources* until the files kept on
 * an agent's work needed that word: *Images* is what these tiles are, so *Files* means one thing.
 */

vi.mock('../../src/shared/asset-url', async (load) => {
  const actual = await load<typeof import('../../src/shared/asset-url')>()
  const sign = document.createElement('canvas').toDataURL()
  return {
    ...actual,
    assetUrl: (path: string) => (path === '/work/sign.png' ? sign : actual.assetUrl(path)),
  }
})

afterEach(() => unmountAll())

const made = (...paths: string[]) => {
  const state = createTranscript()
  paths.forEach((path, index) => {
    applyEvent(state, {
      type: 'image',
      imageId: `img_${String(index)}`,
      path,
      prompt: `picture ${String(index)}`,
    } as unknown as TranscriptEvent)
  })
  return state
}

const panel = (state: ReturnType<typeof createTranscript>, opened: PanelAsset[] = []) =>
  mount(
    SessionFiles as never,
    { state, read: null, canOpen: false, onOpenAsset: (asset: PanelAsset) => opened.push(asset) },
    { width: 380, height: 900 },
  )

const said = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

describe('the agent card draws what its agent made', () => {
  it('🔴 one tile per file — its name and its kind, under a counted Images heading', async () => {
    const m = panel(made('/work/shots/state-a.png', '/work/shots/state-b.png'))
    const section = m.q('panel-assets')
    expect(said(section.querySelector('.title')!)).toBe('Generated images')
    expect(said(section.querySelector('.count')!)).toBe('(2)')
    // ⚑ …and headed by the picture mark, the one a tile falls back to — not the file mark.
    expect(section.querySelector('.head use')!.getAttribute('href')).toBe('#i-chevron')
    section.querySelector<HTMLButtonElement>('.head > button')!.click()
    await nextTick()
    const tiles = m.all('panel-asset')
    expect(tiles.map((tile) => said(tile.querySelector('.tile-name')!))).toEqual([
      'state-a.png',
      'state-b.png',
    ])
    expect(tiles.map((tile) => said(tile.querySelector('.tile-kind')!))).toEqual(['Image', 'Image'])
    expect(tiles[0]!.getAttribute('title')).toBe('Open this image — picture 0')
    // ⚑ Side by side, as the mock draws them, while the column has room.
    expect(tiles[0]!.getBoundingClientRect().top).toBe(tiles[1]!.getBoundingClientRect().top)
  })

  it('🔴 a press opens the file', () => {
    const opened: PanelAsset[] = []
    const m = panel(made('/work/shots/state-a.png'), opened)
    m.q('panel-asset').click()
    expect(opened.map((asset) => asset.name)).toEqual(['state-a.png'])
  })

  it('opens the same image and its complete prompt from the transcript and Files here', async () => {
    const prompt = 'Draw a bakery sign with a small loaf. '.repeat(12) + 'Use blue lettering.'
    const image = {
      type: 'image',
      imageId: 'bakery',
      path: '/work/sign.png',
      prompt,
    } as TranscriptEvent
    const m = mount(
      ConversationPane,
      paneProps({
        record: record([image]),
        drawerOpen: true,
        drawerTab: 'changes',
      }),
      { width: 1068, height: 800 },
    )
    await expect.poll(() => m.all('open-image').length).toBe(1)
    m.q('panel-assets').querySelector<HTMLButtonElement>('.head > button')!.click()
    await nextTick()
    for (const route of ['open-image', 'panel-asset']) {
      const opener = m.q(route)
      opener.focus()
      opener.click()
      await nextTick()
      expect(m.all('image-viewer')).toHaveLength(1)
      const viewer = m.q('image-viewer')
      expect(m.q('panel-preview').contains(viewer)).toBe(true)
      await viewer.querySelector('img')!.decode()
      expect(viewer.querySelector('.name')?.textContent).toBe('sign.png')
      expect(m.q('viewer-prompt').textContent?.trim()).toBe(prompt)
      expect(m.all('overlay-host')).toHaveLength(0)
      viewer.querySelector<HTMLButtonElement>('[data-cy="close-overlay"]')!.click()
      await nextTick()
      expect(m.all('panel-preview')).toHaveLength(0)
      expect(document.activeElement).toBe(opener)
    }
  })

  it('⛔ THE CONTROL — a picture that will not load draws the image mark, never a broken one', async () => {
    const m = panel(made('/nowhere/gone.png'))
    m.q('panel-assets').querySelector<HTMLButtonElement>('.head > button')!.click()
    await nextTick()
    const thumb = m.q('panel-asset').querySelector<HTMLElement>('.thumb')!
    await expect.poll(() => thumb.querySelector('svg.icon') !== null).toBe(true)
    expect(thumb.querySelector('img')).toBeNull()
    expect(visible(thumb.querySelector('svg.icon')!)).toBe(true)
  })

  it('⛔ THE CONTROL — a conversation that made nothing draws no Images', () => {
    const m = panel(createTranscript())
    expect(m.q('session-files')).toBeTruthy()
    expect(m.all('panel-assets')).toHaveLength(0)
  })
})
