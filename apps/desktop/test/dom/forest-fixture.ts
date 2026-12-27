import { nextTick } from 'vue'
import type { Mounted } from './harness'
export {
  conv,
  task,
  withFiles,
  workerConversation,
  ownTask,
  forestOf,
  viewOf,
  readingOf,
  viewFromWhoCalled,
} from '../lib/forest-fixture'

/** ⚑ **Vue Flow draws its cards a frame after the mount** — wait for that frame, then the next tick. */
export async function forestDrawn(): Promise<void> {
  await nextTick()
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  await nextTick()
}

/** One event of a hand on the drawing, as a pointer and as a mouse. */
export function hand(m: Mounted, name: 'down' | 'move' | 'up', y: number, button = 0): void {
  const at = { bubbles: true, cancelable: true, view: window, clientX: 300, clientY: y, button }
  const to = name === 'down' ? m.host.querySelector('.vue-flow__pane')! : window
  to.dispatchEvent(new PointerEvent(`pointer${name}`, at))
  to.dispatchEvent(new MouseEvent(`mouse${name}`, at))
}
