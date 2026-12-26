import { afterEach, expect, it, vi } from 'vitest'
import html from '../../../../plugins/whatsapp/ui/index.html?raw'
import script from '../../../../plugins/whatsapp/ui/app.js?raw'
import css from '../../../../plugins/whatsapp/ui/style.css?raw'
import loadScript from '../../../../plugins/shared/ui/settings-load-state.js?raw'
import rpcScript from '../../../../plugins/shared/ui/rpc.js?raw'
import baseCss from '../../../../plugins/shared/ui/base.css?raw'

const cleanup: Array<() => void> = []
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose()
})

interface LinkStatus {
  state: string
  account: string
  qr: { size: number; bits: string } | null
}
async function settingsPage({
  height = 900,
  status = { state: 'linked', account: 'Fictional phone', qr: null } as LinkStatus,
} = {}) {
  const frame = document.createElement('iframe')
  frame.style.cssText = `width: 1200px; height: ${height}px; border: 0`
  const fixture = `
    window.fixture = {
      requests: [], fail: false, refuse: false, readDelay: 0,
      snapshot: {
        configRevision: 0,
        status: ${JSON.stringify(status)},
        read: false, prefix: true,
        groups: [
          { jid: '120363000000000001@g.us', name: 'Zulu Team', canWrite: false },
          { jid: '120363000000000002@g.us', name: 'Birch Club', canWrite: true },
          { jid: '120363000000000003@g.us', name: 'ATLAS Team', canWrite: false },
          { jid: '120363000000000004@g.us', name: 'amber Club', canWrite: true }
        ]
      }
    }
    const answer = (packet, ok = true) => window.postMessage({ channel: packet.channel, requestId: packet.requestId, ok, data: packet.method === 'read' ? window.fixture.snapshot : {} }, location.origin)
    window.addEventListener('message', (event) => {
      const packet = event.data
      if (packet?.channel !== 'brocrew-plugin-ui:v1' || typeof packet.ok === 'boolean') return
      window.fixture.requests.push(packet)
      // As the app does: a change made with an older revision is refused, and each one uses one up.
      if (packet.method === 'proposeConfig' && !window.fixture.refuse) {
        if (packet.configRevision !== window.fixture.snapshot.configRevision) return answer(packet, false)
        window.fixture.snapshot.configRevision++
      }
      if (packet.payload?.action === 'refresh-groups') {
        Object.assign(window.fixture.snapshot, { refreshing: true, groupsFailed: false })
        answer(packet)
      } else if (packet.method === 'proposeConfig' && window.fixture.refuse) {
        answer(packet, false)
      } else if (packet.method === 'proposeConfig') {
        if (packet.payload.action === 'set-group-write') window.fixture.snapshot.groups.find((g) => g.jid === packet.payload.group).canWrite = packet.payload.enabled
        answer(packet)
      } else setTimeout(() => answer(packet), window.fixture.readDelay)
    })
    document.addEventListener('finish-refresh', () => Object.assign(window.fixture.snapshot, { refreshing: false, groupsFailed: window.fixture.fail }))
  `
  const source = html
    .replace('<link rel="stylesheet" href="base.css" />', `<style>${baseCss}</style>`)
    .replace('<link rel="stylesheet" href="style.css" />', `<style>${css}</style>`)
    .replace('<script src="rpc.js"></script>', `<script>${rpcScript}</script>`)
    .replace('<script src="settings-load-state.js"></script>', `<script>${loadScript}</script>`)
    .replace(
      '<script type="module" src="app.js"></script>',
      `<script>${fixture}</script><script>${script}</script>`,
    )
  const url = URL.createObjectURL(new Blob([source], { type: 'text/html' }))
  const loaded = new Promise<void>((resolve, reject) => {
    frame.addEventListener('load', () => resolve(), { once: true })
    frame.addEventListener('error', () => reject(new Error('Settings iframe did not load')), {
      once: true,
    })
  })
  frame.src = url
  document.body.append(frame)
  cleanup.push(() => {
    frame.remove()
    URL.revokeObjectURL(url)
  })
  await loaded
  await vi.waitFor(() =>
    expect(frame.contentDocument?.querySelectorAll('.group-name')).toHaveLength(4),
  )
  const doc = frame.contentDocument!
  const fixtureState = (
    frame.contentWindow as unknown as {
      fixture: {
        requests: Array<{ method: string; payload: { action?: string; enabled?: boolean } }>
        fail: boolean
        refuse: boolean
        readDelay: number
        snapshot: {
          status: LinkStatus
          groups: Array<{ jid: string; name: string; canWrite: boolean; watching?: string[] }>
        }
      }
    }
  ).fixture
  const filter = doc.querySelector<HTMLInputElement>('#group-filter')!
  const names = () => [...doc.querySelectorAll('.group-name')].map((node) => node.textContent)
  const search = (value: string) => {
    filter.value = value
    filter.dispatchEvent(new Event('input'))
  }
  const refresh = doc.querySelector<HTMLButtonElement>('#refresh-groups')!
  return { doc, fixture: fixtureState, names, search, refresh }
}

it('filters names without case, keeps writing groups first and sorts each part by name', async () => {
  const p = await settingsPage()
  expect(p.names()).toEqual(['amber Club', 'Birch Club', 'ATLAS Team', 'Zulu Team'])
  p.search('tEaM')
  expect(p.names()).toEqual(['ATLAS Team', 'Zulu Team'])
  p.search('120363')
  expect(p.names()).toEqual([])
  p.search('no such group')
  expect(p.names()).toEqual([])
  p.search('')
  expect(p.names()).toHaveLength(4)
  const switches = p.doc.querySelectorAll<HTMLInputElement>('#groups input')
  const atlas = switches[2]!
  atlas.checked = true
  atlas.dispatchEvent(new Event('change'))
  await vi.waitFor(() =>
    expect(p.names()).toEqual(['amber Club', 'ATLAS Team', 'Birch Club', 'Zulu Team']),
  )
  const main = p.doc.querySelector('main')!.getBoundingClientRect()
  expect(main.width).toBe(p.doc.documentElement.clientWidth)
})

it('waits for a slow iframe load before checking its initial groups', async () => {
  const append = document.body.append.bind(document.body)
  let timer: ReturnType<typeof setTimeout> | undefined
  const delayed = vi.spyOn(document.body, 'append').mockImplementationOnce((...nodes) => {
    timer = setTimeout(() => append(...nodes), 1200)
  })
  try {
    const p = await settingsPage()
    expect(p.names()).toEqual(['amber Club', 'Birch Club', 'ATLAS Team', 'Zulu Team'])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    delayed.mockRestore()
  }
})

it('refreshes through the bridge action without blocking the page, then keeps the filter and writing choices', async () => {
  const p = await settingsPage()
  p.search('team')
  p.refresh.click()
  await vi.waitFor(() =>
    expect(p.fixture.requests.some((r) => r.payload?.action === 'refresh-groups')).toBe(true),
  )
  expect(p.refresh.textContent).toBe('Refreshing…')
  expect(p.refresh.disabled).toBe(true)
  p.search('club')
  expect(p.names()).toEqual(['amber Club', 'Birch Club'])
  const read = p.doc.querySelector<HTMLInputElement>('#read')!
  expect(read.disabled).toBe(false)
  read.checked = true
  read.dispatchEvent(new Event('change'))
  await vi.waitFor(() =>
    expect(
      p.fixture.requests.some(
        (r) => r.payload?.action === 'set-read' && r.payload.enabled === true,
      ),
    ).toBe(true),
  )
  const write = p.doc.querySelector<HTMLInputElement>('#groups input')!
  expect(write.disabled).toBe(false)
  write.checked = false
  write.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(p.fixture.snapshot.groups[3]!.canWrite).toBe(false))
  expect(p.refresh.textContent).toBe('Refreshing…')
  write.checked = true
  p.doc.querySelector<HTMLInputElement>('#groups li:last-child input')!.checked = true
  p.doc.querySelector('#groups li:last-child input')!.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(p.fixture.snapshot.groups[3]!.canWrite).toBe(true))
  p.refresh.click()
  expect(p.fixture.requests.filter((r) => r.payload?.action === 'refresh-groups')).toHaveLength(1)
  p.fixture.snapshot.groups.push({
    jid: '120363000000000005@g.us',
    name: 'Cedar Club',
    canWrite: false,
  })
  p.doc.dispatchEvent(new Event('finish-refresh'))
  await vi.waitFor(() => expect(p.refresh.textContent).toBe('Refresh'), { timeout: 4000 })
  expect(p.refresh.disabled).toBe(false)
  expect(p.names()).toEqual(['amber Club', 'Birch Club', 'Cedar Club'])
  expect(
    [...p.doc.querySelectorAll<HTMLInputElement>('#groups input')].map((input) => input.checked),
  ).toEqual([true, true, false])
})

it('ends the refreshing state after a failure and leaves the last list usable', async () => {
  const p = await settingsPage()
  p.fixture.fail = true
  p.refresh.click()
  await vi.waitFor(() =>
    expect(p.fixture.requests.some((r) => r.payload?.action === 'refresh-groups')).toBe(true),
  )
  p.doc.dispatchEvent(new Event('finish-refresh'))
  await vi.waitFor(() => expect(p.refresh.disabled).toBe(false), { timeout: 4000 })
  expect(p.refresh.textContent).toBe('Refresh')
  const failed = p.doc.querySelector('#refresh-failed')!
  expect(failed.textContent).toBe("Couldn't refresh. This list may be old.")
  p.search('atlas')
  expect(p.names()).toEqual(['ATLAS Team'])
  // The page reads its state again every 1.5 seconds; the message stays until the next try.
  const reads = () => p.fixture.requests.filter((r) => r.method === 'read').length
  const before = reads()
  await vi.waitFor(() => expect(reads()).toBeGreaterThan(before + 1), { timeout: 6000 })
  expect(failed.textContent).toBe("Couldn't refresh. This list may be old.")
  p.refresh.click()
  expect(failed.textContent).toBe('')
})

it('keeps every switch pressed right after Refresh, though the page hears of each change only later', async () => {
  const p = await settingsPage()
  p.fixture.readDelay = 400
  const inputs = () => [...p.doc.querySelectorAll<HTMLInputElement>('#groups input')]
  p.refresh.click()
  for (const [index, on] of [
    [0, false],
    [3, true],
  ] as const) {
    inputs()[index]!.checked = on
    inputs()[index]!.dispatchEvent(new Event('change'))
  }
  // Nothing goes back on the way, not even for a moment.
  const seen = new Set<string>()
  const look = setInterval(() => seen.add(p.doc.querySelector('#status')!.textContent!), 20)
  await vi.waitFor(
    () =>
      expect(p.fixture.snapshot.groups.map((one) => one.canWrite)).toEqual([
        true,
        true,
        false,
        false,
      ]),
    { timeout: 4000 },
  )
  await vi.waitFor(
    () => expect(p.names()).toEqual(['Birch Club', 'Zulu Team', 'amber Club', 'ATLAS Team']),
    {
      timeout: 4000,
    },
  )
  clearInterval(look)
  expect(inputs().map((input) => input.checked)).toEqual([true, true, false, false])
  expect([...seen]).toEqual(['Linked.'])
})

it('says that WhatsApp gives no groups, not that there are none, and shows them once it does', async () => {
  const p = await settingsPage()
  const kept = p.fixture.snapshot.groups
  const shown = () => p.doc.querySelector('#groups')!.textContent
  Object.assign(p.fixture.snapshot, { groups: [], groupsFailed: true })
  await vi.waitFor(
    () => expect(shown()).toBe("WhatsApp isn't giving the groups right now. Reading still works."),
    { timeout: 4000 },
  )
  expect(p.doc.querySelector('#refresh-failed')!.textContent).toBe('')
  Object.assign(p.fixture.snapshot, { groups: [], groupsFailed: false })
  await vi.waitFor(() => expect(shown()).toBe('No groups yet.'), { timeout: 4000 })
  Object.assign(p.fixture.snapshot, { groups: kept, groupsFailed: true })
  await vi.waitFor(() => expect(p.names()).toHaveLength(4), { timeout: 4000 })
  expect(p.doc.querySelector('#refresh-failed')!.textContent).toBe(
    "Couldn't refresh. This list may be old.",
  )
})

it('says that a change was refused until the next press, and shows the switch as it is', async () => {
  const p = await settingsPage()
  const reads = () => p.fixture.requests.filter((r) => r.method === 'read').length
  const amber = () => p.doc.querySelector<HTMLInputElement>('#groups input')!
  const press = (on: boolean) => {
    amber().checked = on
    amber().dispatchEvent(new Event('change'))
  }
  p.fixture.refuse = true
  press(false)
  const status = p.doc.querySelector('#status')!
  await vi.waitFor(() => expect(status.textContent).toBe('Plugin unavailable. Try again.'))
  expect(amber().checked).toBe(true)
  const before = reads()
  await vi.waitFor(() => expect(reads()).toBeGreaterThan(before), { timeout: 4000 })
  expect(status.textContent).toBe('Plugin unavailable. Try again.')
  p.fixture.refuse = false
  press(false)
  await vi.waitFor(() => expect(status.textContent).toBe('Linked.'))
  expect(p.fixture.snapshot.groups[3]!.canWrite).toBe(false)
})

it('keeps reading and the robot prefix above a short list with its controls outside the scroll', async () => {
  const p = await settingsPage()
  const top = (selector: string) => p.doc.querySelector(selector)!.getBoundingClientRect().top
  expect(top('#status')).toBeLessThan(top('#unlink'))
  expect(top('#unlink')).toBeLessThan(top('#read'))
  expect(top('#read')).toBeLessThan(top('#prefix'))
  expect(top('#prefix')).toBeLessThan(top('h2'))
  expect(top('h2')).toBeLessThan(top('#group-filter'))
  expect(top('#group-filter')).toBeLessThan(top('#groups'))
  p.fixture.snapshot.groups.push(
    ...Array.from({ length: 60 }, (_, i) => ({
      jid: `120363000000001${String(i).padStart(3, '0')}@g.us`,
      name: `Fictional group ${i}`,
      canWrite: false,
    })),
  )
  p.refresh.click()
  await vi.waitFor(() =>
    expect(p.fixture.requests.some((r) => r.payload?.action === 'refresh-groups')).toBe(true),
  )
  p.doc.dispatchEvent(new Event('finish-refresh'))
  await vi.waitFor(() => expect(p.names()).toHaveLength(64))
  const list = p.doc.querySelector<HTMLElement>('#groups')!
  expect(list.clientHeight).toBeLessThanOrEqual(320)
  expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
  expect(p.doc.defaultView!.getComputedStyle(list).overflowY).toBe('auto')
  const filterTop = top('#group-filter')
  const refreshTop = top('#refresh-groups')
  list.scrollTop = 200
  expect(list.scrollTop).toBe(200)
  expect(top('#group-filter')).toBe(filterTop)
  expect(top('#refresh-groups')).toBe(refreshTop)
  const zulu = [...list.querySelectorAll('li')]
    .find((li) => li.textContent!.includes('Zulu Team'))!
    .querySelector('input')!
  zulu.checked = true
  zulu.dispatchEvent(new Event('change'))
  await vi.waitFor(() =>
    expect(p.names().slice(0, 3)).toEqual(['amber Club', 'Birch Club', 'Zulu Team']),
  )
  const birch = [...list.querySelectorAll('li')]
    .find((li) => li.textContent!.includes('Birch Club'))!
    .querySelector('input')!
  birch.checked = false
  birch.dispatchEvent(new Event('change'))
  await vi.waitFor(() =>
    expect(p.names().slice(0, 4)).toEqual(['amber Club', 'Zulu Team', 'ATLAS Team', 'Birch Club']),
  )
})

it('shows watching conversations on their existing group row and removes the label when none remain', async () => {
  const p = await settingsPage()
  const group = p.fixture.snapshot.groups[0]
  if (!group) throw new Error('Expected the first settings group.')
  const refresh = async () => {
    const before = p.fixture.requests.length
    p.refresh.click()
    await vi.waitFor(() =>
      expect(
        p.fixture.requests
          .slice(before)
          .some((request) => request.payload?.action === 'refresh-groups'),
      ).toBe(true),
    )
    p.doc.dispatchEvent(new Event('finish-refresh'))
    await vi.waitFor(() => expect(p.refresh.disabled).toBe(false), { timeout: 4000 })
  }
  group.watching = ['Rowing assistant', 'Second conversation']
  p.search('zulu')
  await refresh()
  expect(p.doc.querySelectorAll('#groups li')).toHaveLength(1)
  expect(p.doc.querySelector('.group-watchers')?.textContent).toBe(
    'Watching: Rowing assistant, Second conversation',
  )
  expect(p.doc.querySelectorAll('#groups input[role="switch"]')).toHaveLength(1)
  group.watching = []
  await refresh()
  expect(p.doc.querySelector('.group-watchers')).toBeNull()
})

const size = 61
const pairing = {
  state: 'pairing',
  account: '',
  qr: { size, bits: '10'.repeat(size * size).slice(0, size * size) },
}
it.each([
  { height: 420, when: 'while the page is open' },
  { height: 200, when: 'while the page is open' },
  { height: 420, when: 'before the page opens' },
  { height: 200, when: 'before the page opens' },
])(
  'shows the whole code in a window part $height px high, made $when',
  async ({ height, when }) => {
    const p = await settingsPage({
      height,
      ...(when === 'before the page opens' ? { status: pairing } : {}),
    })
    p.fixture.snapshot.status = pairing
    const code = p.doc.querySelector<HTMLCanvasElement>('#code')!
    await vi.waitFor(() => expect(code.offsetHeight).toBeGreaterThan(0), { timeout: 5000 })
    const box = code.getBoundingClientRect()
    expect(box.width).toBeCloseTo(box.height, 0)
    expect(box.top).toBeGreaterThanOrEqual(0)
    expect(box.bottom).toBeLessThanOrEqual(p.doc.defaultView!.innerHeight)
  },
)
