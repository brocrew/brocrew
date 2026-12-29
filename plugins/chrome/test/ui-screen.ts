import fs from 'node:fs'
import vm from 'node:vm'
import { expect } from 'vitest'

/** The settings page's own code on a stand-in page. */
export function screen(withTimers = false) {
  class Element {
    textContent = ''
    dataset: Record<string, string> = {}
    get childElementCount() {
      return this.children.length
    }
    children: Element[] = []
    listeners = new Map<string, (event: unknown) => void>()
    value = 'fern'
    append(...nodes: Element[]) {
      this.children.push(...nodes)
    }
    prepend(...nodes: Element[]) {
      this.children.unshift(...nodes)
    }
    replaceChildren(...nodes: Element[]) {
      this.children = nodes
    }
    addEventListener(type: string, callback: (event: unknown) => void) {
      this.listeners.set(type, callback)
    }
    checkValidity() {
      return true
    }
    focus() {}
    select() {}
  }
  const nodes = new Map(
    [
      '#status',
      '#profiles',
      '#tabs',
      '#create',
      '#name',
      '#blocked',
      '#block',
      '#site',
      '#site-error',
      '#not-blocked',
    ].map((id) => [id, new Element()]),
  )
  const events = new Map<string, (event: unknown) => void>()
  const packets: Record<string, unknown>[] = []
  const origin = 'brocrew-plugin://fictional-view'
  let interval = () => {}
  const window = {
    addEventListener: (type: string, callback: (event: unknown) => void) =>
      events.set(type, callback),
    postMessage: (packet: Record<string, unknown>, target: string) => {
      expect(target).toBe(origin)
      packets.push(packet)
    },
  }
  vm.runInNewContext(
    fs.readFileSync('plugins/shared/ui/rpc.js', 'utf8') +
      '\n' +
      fs.readFileSync('plugins/shared/ui/settings-load-state.js', 'utf8') +
      '\n' +
      fs.readFileSync('plugins/chrome/ui/app.js', 'utf8'),
    {
      window,
      location: { origin },
      document: {
        querySelector: (id: string) => nodes.get(id),
        querySelectorAll: () => [nodes.get('#profiles'), nodes.get('#create')],
        createElement: () => new Element(),
      },
      setTimeout: withTimers ? setTimeout : () => 1,
      clearTimeout: withTimers ? clearTimeout : () => {},
      setInterval: (callback: () => void) => {
        interval = callback
        return 1
      },
      clearInterval() {},
      CSS: { escape: (value: string) => value },
    },
  )
  return {
    nodes,
    events,
    packets,
    tick: () => interval(),
    reply(result: unknown, source: unknown = window, packet = packets[0], ok = true) {
      events.get('message')!({
        source,
        origin,
        data: {
          channel: 'brocrew-plugin-ui:v1',
          requestId: packet.requestId,
          ok,
          ...(ok ? { data: result } : { error: result }),
        },
      })
    },
  }
}
export async function settle() {
  await Promise.resolve()
  await Promise.resolve()
}
