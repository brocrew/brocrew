import { expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, reactive, watch } from 'vue'
import { useMessagePaths, usePathsIn } from '../src/renderer/src/composables/useMessagePaths'
import { markPathsIn, pathsNamedIn } from '../src/renderer/src/lib/the-paths-a-message-names'

vi.mock('../src/renderer/src/lib/the-paths-a-message-names', async (original) => {
  const actual =
    await original<typeof import('../src/renderer/src/lib/the-paths-a-message-names')>()
  return {
    ...actual,
    markPathsIn: vi.fn(actual.markPathsIn),
    pathsNamedIn: vi.fn(actual.pathsNamedIn),
  }
})

const searches = () =>
  vi.mocked(markPathsIn).mock.calls.length + vi.mocked(pathsNamedIn).mock.calls.length

it.each(['on a server', 'on this computer'])(
  'searches a message for paths once, however often the state of its conversation %s is renewed',
  async (where) => {
    vi.clearAllMocks()
    const record = reactive({
      sessionId: 'sess_1',
      meta: { liveness: { state: 'live', since: 0 } },
      messages: ['<p>One notes/a.md</p>', '<p>Two notes/b.md</p>', '<p>Three</p>'],
    })
    const resolve = vi.fn(async ({ texts }: { texts: readonly string[] }) =>
      texts.map((text) => ({ found: false as const, text })),
    )
    const scope = effectScope()
    await scope.run(async () => {
      const here = useMessagePaths(
        () => record.sessionId,
        () => ({ resolve, reveal: vi.fn(), open: null }),
        where === 'on a server'
          ? { away: () => record.meta.liveness.state === 'disconnected' }
          : {
              away: () => record.meta.liveness.state === 'disconnected',
              panel: () => ({
                open: vi.fn(),
                website: vi.fn(),
                pressed: () => () => true,
                inSight: () => true,
              }),
            },
      )
      /** One shown message, drawn again whenever what it is drawn from is new. */
      const shows = (html: string) => {
        const paths = usePathsIn(
          () => here.value,
          () => [html],
        )
        const drawn = computed(() => paths.mark(html))
        watch(drawn, () => {}, { immediate: true })
      }
      record.messages.forEach(shows)
      const settled = async () => {
        for (let i = 0; i < 5; i += 1) await nextTick()
      }
      const stands = async (state: string) => {
        record.meta = { ...record.meta, liveness: { state, since: record.meta.liveness.since + 1 } }
        await settled()
      }
      await settled()
      const once = searches()
      const askedOnce = resolve.mock.calls.length
      expect(askedOnce).toBeGreaterThan(0)
      for (let i = 0; i < 100; i += 1) await stands(i % 10 === 0 ? 'silent' : 'live')
      expect(searches()).toBe(once)
      // Nor is the app asked again about a file that was not there.
      expect(resolve.mock.calls.length).toBe(askedOnce)
      // A new message is searched, and the others are not.
      shows('<p>Four notes/d.md</p>')
      await settled()
      const withANewOne = searches()
      expect(withANewOne - once).toBeLessThan(once)
      await stands('live')
      expect(searches()).toBe(withANewOne)
      // Away and back: what could not be answered meanwhile is asked again.
      const asked = resolve.mock.calls.length
      await stands('disconnected')
      await stands('live')
      expect(resolve.mock.calls.length).toBeGreaterThan(asked)
    })
    scope.stop()
  },
)
