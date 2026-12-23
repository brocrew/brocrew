import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, nextTick, shallowRef } from 'vue'
import TeamForest from '../../src/renderer/src/components/TeamForest.vue'
import { conv, forestDrawn, task, viewOf } from './forest-fixture'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

/** Ada started Ana and Arjun, and gave each a piece. */
const family = (pieceOfArjun: string) =>
  viewOf([
    conv('sess_ada', null),
    conv('sess_ana', 'sess_ada'),
    conv('sess_arjun', 'sess_ada'),
    task('sess_ana', 'work_ana', 'W1.1', 'Opening hours', 'sess_ada'),
    task('sess_arjun', 'work_arjun', 'W1.2', pieceOfArjun, 'sess_ada'),
  ])

/** While agents work the graph is read many times a second, mostly with one card changed. */
it('a change of one card draws that card and moves none', async () => {
  // Each card asks for its pieces' file counts as it is drawn, so the asking counts the drawing.
  const drawn: string[] = []
  const fileCounts = new Map<string, number>()
  fileCounts.get = (piece) => {
    drawn.push(piece)
    return undefined
  }
  const view = shallowRef(family('Bread prices'))
  const m = mount(
    defineComponent({ setup: () => () => h(TeamForest, { view: view.value, fileCounts }) }),
    {},
    { width: 900, height: 600 },
  )
  await forestDrawn()
  await forestDrawn()
  expect(drawn).toContain('work_ana')
  expect(drawn).toContain('work_arjun')
  const places = () =>
    [...m.host.querySelectorAll<HTMLElement>('.vue-flow__node')].map((node) => node.style.transform)
  const before = places()

  drawn.length = 0
  view.value = family('Cake prices')
  await nextTick()
  await forestDrawn()
  expect(m.q('forest-row-sess_arjun').textContent).toContain('Cake prices')
  expect(drawn).toContain('work_arjun')
  expect(drawn).not.toContain('work_ana')
  expect(places()).toEqual(before)

  drawn.length = 0
  view.value = family('Cake prices')
  await nextTick()
  await forestDrawn()
  expect(drawn).toEqual([])
})
