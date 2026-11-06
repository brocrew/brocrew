import fs from 'node:fs'
import vm from 'node:vm'
import { expect } from 'vitest'

export function chromeSettingsScreen() {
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
    ['#status', '#profiles', '#tabs', '#create', '#name'].map((id) => [id, new Element()]),
  )
  const events = new Map<string, (event: unknown) => void>()
  type Packet = Record<string, unknown> & {
    params: { tool: string; arguments: Record<string, unknown> }
  }
  const packets: Packet[] = []
  const origin = 'brocrew-plugin://fictional-view'
  let interval = () => {}
  const window = {
    addEventListener: (type: string, callback: (event: unknown) => void) =>
      events.set(type, callback),
    postMessage: (packet: Record<string, unknown>, target: string) => {
      expect(target).toBe(origin)
      packets.push(packet as Packet)
    },
  }
  vm.runInNewContext(fs.readFileSync('plugins/chrome/ui/app.js', 'utf8'), {
    window,
    location: { origin },
    document: { querySelector: (id: string) => nodes.get(id), createElement: () => new Element() },
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval: (callback: () => void) => {
      interval = callback
      return 1
    },
    clearInterval() {},
    CSS: { escape: (value: string) => value },
  })
  return {
    nodes,
    events,
    packets,
    tick: () => interval(),
    reply(result: unknown, source: unknown = window, packet = packets[0], ok = true) {
      this.rawReply(
        {
          status: 'result',
          result: {
            content: [{ type: 'text', text: JSON.stringify(result ?? { completed: true }) }],
          },
        },
        source,
        packet,
        ok,
      )
    },
    rawReply(result: unknown, source: unknown = window, packet = packets[0], ok = true) {
      events.get('message')!({
        source,
        origin,
        data: {
          channel: 'brocrew-plugin-tools:v1',
          requestId: packet.requestId,
          ok,
          data: result,
        },
      })
    },
  }
}
