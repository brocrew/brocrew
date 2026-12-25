import fs from 'node:fs'
import vm from 'node:vm'
import { expect, it, vi } from 'vitest'
function screen(withTimers = false) {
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
it('draws a late host reply and ignores a reply after page close', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const view = screen(true)
    await vi.advanceTimersByTimeAsync(10_001)
    const snapshot = {
      configRevision: 1,
      profiles: [{ name: 'fern', enabled: true, open: true }],
      tabs: [],
    }
    view.reply(snapshot)
    await settle()
    expect(view.nodes.get('#profiles')!.children[0]?.dataset.profile).toBe('fern')

    view.tick()
    const pending = view.packets.at(-1)!
    expect(pending.requestId).toBe('2')
    view.events.get('pagehide')!({})
    view.reply({ ...snapshot, profiles: [] }, undefined, pending)
    await settle()
    expect(view.nodes.get('#profiles')!.children[0]?.dataset.profile).toBe('fern')
  } finally {
    vi.useRealTimers()
  }
})

it('uses only bounded DOM RPC, displays current windows/tabs as text, and proposes opening without a login state', async () => {
  const view = screen()
  expect(view.packets).toEqual([
    {
      channel: 'brocrew-plugin-ui:v1',
      requestId: '1',
      method: 'read',
      payload: { surface: 'chrome' },
      configRevision: 0,
    },
  ])
  const snapshot = {
    configRevision: 3,
    profiles: [{ name: 'fern', enabled: true, open: true }],
    tabs: [
      { profile: 'fern', title: '<script>fictional</script>', url: 'https://fictional.invalid/' },
    ],
  }
  view.reply(snapshot, {})
  await Promise.resolve()
  expect(view.nodes.get('#profiles')!.children).toHaveLength(0)
  view.reply(snapshot)
  await settle()
  const row = view.nodes.get('#profiles')!.children[0]
  expect(row.dataset.profile).toBe('fern')
  const heading = row.children[0]
  expect(heading.children.slice(0, 2).map((child) => child.textContent)).toEqual(['fern', 'Open'])
  const actions = heading.children[2]
  expect(actions.children.map((child) => child.textContent)).toEqual(['On', 'Open window'])
  expect(actions.children[0]).toMatchObject({
    role: 'switch',
    ariaChecked: 'true',
    ariaLabel: 'fern: on',
  })
  const details = row.children[1]
  expect(details.children[0].textContent).toBe('Open tabs')
  const tab = details.children[1].children[0]
  expect(tab.children.map((child) => child.textContent)).toEqual([
    '<script>fictional</script>',
    'https://fictional.invalid/',
  ])
  actions.children[1].listeners.get('click')!({})
  expect(view.packets.at(-1)).toEqual({
    channel: 'brocrew-plugin-ui:v1',
    requestId: '2',
    method: 'proposeConfig',
    payload: { action: 'open-window', profile: 'fern' },
    configRevision: 3,
  })
  expect(view.packets.every((packet) => !JSON.stringify(packet).includes('Token'))).toBe(true)
  view.events.get('pagehide')!({})
})
it('offers "Turn on" for the BroCrew helper only where the person turned it off', async () => {
  const view = screen()
  view.reply({
    configRevision: 1,
    profiles: [
      { name: 'fern', enabled: true, open: true, helperOff: true },
      { name: 'willow', enabled: true, open: true, helperOff: false },
      { name: 'aspen', enabled: false, open: false, helperOff: true },
      { name: 'birch', enabled: true, open: false },
    ],
    tabs: [],
  })
  await settle()
  const [fern, willow, aspen, birch] = view.nodes.get('#profiles')!.children
  expect(fern.children).toHaveLength(3)
  const line = fern.children[1]
  expect(line.children.map((child) => child.textContent)).toEqual(['Helper off.', 'Turn on'])
  for (const row of [willow, aspen, birch]) expect(row.children).toHaveLength(2)
  line.children[1].listeners.get('click')!({})
  expect(view.packets.at(-1)).toMatchObject({
    method: 'proposeConfig',
    payload: { action: 'helper-on', profile: 'fern' },
    configRevision: 1,
  })
  view.events.get('pagehide')!({})
})
it('shows the reviewed empty-profile message', async () => {
  const view = screen()
  view.reply({ configRevision: 0, profiles: [], tabs: [] })
  await settle()
  expect(view.nodes.get('#profiles')!.children[0].textContent).toBe(
    'No profiles yet. Create one to get started.',
  )
})
it('names the profile and deleted data before the person confirms, and Cancel sends no proposal', async () => {
  const { view, row } = await profileView({ configRevision: 3 })
  expandedAction(row, 'Delete').listeners.get('click')!({})
  const confirmation = detailPart(row(), 'profile-delete-confirmation')!
  expect(confirmation.children[0].textContent).toBe(
    'Delete “fern”? This removes its browsing data, cookies, sign-ins and profile downloads. Agents can no longer use it.',
  )
  expect(view.packets).toHaveLength(1)
  confirmation.children[1].listeners.get('click')!({})
  expect(detailPart(row(), 'profile-delete-confirmation')).toBeUndefined()
  expect(view.packets).toHaveLength(1)
  view.events.get('pagehide')!({})
})
it('sends only the confirmed person proposal and keeps a plain retry message on refusal', async () => {
  const { view, snapshot, row } = await profileView({ configRevision: 3, open: true })
  expandedAction(row, 'Delete').listeners.get('click')!({})
  const confirmation = detailPart(row(), 'profile-delete-confirmation')!
  confirmation.children[2].listeners.get('click')!({})
  const proposal = view.packets.at(-1)!
  expect(proposal).toMatchObject({
    method: 'proposeConfig',
    payload: { action: 'delete-profile', profile: 'fern', confirm: 'fern' },
    configRevision: 3,
  })
  view.reply(undefined, undefined, proposal, false)
  await settle()
  expect(view.packets.at(-1)?.method).toBe('read')
  view.reply(snapshot, undefined, view.packets.at(-1))
  await settle()
  const refusal = detailPart(row(), 'profile-delete-confirmation')!
  expect(refusal.children.at(-1)!.textContent).toContain(
    'Turn it off and wait for agent work to finish',
  )
  expect(view.packets.filter((p) => p.method === 'proposeConfig')).toHaveLength(1)
  view.events.get('pagehide')!({})
})

it.each([true, false])(
  'explains a failed delete using the actual enabled transition: %s',
  async (wasEnabled) => {
    const view = screen()
    view.reply({
      configRevision: 3,
      profiles: [{ name: 'fern', enabled: wasEnabled, open: false }],
      tabs: [],
    })
    await settle()
    const row = () => rowAt(view)
    expandedAction(row, 'Delete').listeners.get('click')!({})
    detailPart(row(), 'profile-delete-confirmation')!.children[2].listeners.get('click')!({})
    view.reply(undefined, undefined, view.packets.at(-1), false)
    await settle()
    expect(view.packets.at(-1)?.method).toBe('read')
    view.reply(
      { configRevision: 4, profiles: [{ name: 'fern', enabled: false, open: false }], tabs: [] },
      undefined,
      view.packets.at(-1),
    )
    await settle()
    const confirmation = detailPart(row(), 'profile-delete-confirmation')!
    expect(confirmation.children.at(-1)?.textContent).toBe(
      wasEnabled
        ? 'Couldn’t remove all of this profile’s data; it’s turned off. Try again.'
        : 'Couldn’t delete this profile. It’s turned off. Wait for agent work to finish, then try again.',
    )
    expect(
      view.nodes.get('#profiles')!.children[0].children[0].children[2].children[0],
    ).toMatchObject({ textContent: 'On', role: 'switch', ariaChecked: 'false' })
    expect(view.packets.filter((packet) => packet.method === 'proposeConfig')).toHaveLength(1)
    expect(confirmation.children[2].textContent).toBe('Try again')
    view.events.get('pagehide')!({})
  },
)

it.each([
  { label: 'success', success: true, error: undefined, message: 'Running' },
  {
    label: 'duplicate',
    success: false,
    error: 'A profile with that name already exists.',
    message: 'A profile with that name already exists.',
  },
  {
    label: 'bad name',
    success: false,
    error: 'Profile names are 1-32 characters of a-z, 0-9 and dash.',
    message: 'Profile names are 1-32 characters of a-z, 0-9 and dash.',
  },
  {
    label: 'reserved name',
    name: 'local-fern',
    success: false,
    error: 'Profile name is invalid or reserved.',
    message: 'Profile name is invalid or reserved.',
  },
  {
    label: 'call failure',
    success: false,
    error: 'Plugin unavailable. Try again.',
    message: 'Couldn’t confirm profile creation. Try again.',
  },
  {
    label: 'internal error',
    success: false,
    error: 'EIO opening /fictional/profile/registry.json',
    message: 'Couldn’t confirm profile creation. Try again.',
  },
])(
  'reports Create profile $label without clearing an unconfirmed name',
  async ({ success, error, message, name = 'fern' }) => {
    const view = screen()
    const snapshot = { configRevision: 1, profiles: [], tabs: [] }
    view.reply(snapshot)
    await settle()
    view.tick()
    const poll = view.packets.at(-1)
    const input = view.nodes.get('#name')!
    input.value = name
    view.nodes.get('#create')!.listeners.get('submit')!({ preventDefault() {} })
    const create = view.packets.at(-1)!
    expect(create.payload).toEqual({ action: 'create-profile', profile: name })
    expect(input.value).toBe(name)
    view.reply(error, undefined, create, success)
    await settle()
    expect(input.value).toBe(success ? '' : name)
    expect(view.nodes.get('#status')!.textContent).toBe(message)
    view.reply(snapshot, undefined, poll)
    await settle()
    expect(view.nodes.get('#status')!.textContent).toBe(message)
    if (success) {
      expect(view.packets.at(-1)?.method).toBe('read')
      // A follow-up refresh failure does not undo an acknowledged creation.
      view.reply(undefined, undefined, view.packets.at(-1), false)
      await settle()
      expect(input.value).toBe('')
    }
    view.events.get('pagehide')!({})
  },
)

it.each([
  ['My shop', 'my-shop'],
  ['Work', 'work-2'],
  ['Crème brûlée & tea', 'creme-brulee-tea'],
  ['Local news', 'news'],
  ['Работа', 'profile'],
  ['A name that is far longer than thirty-two letters', 'a-name-that-is-far-longer-th'],
])('takes the name %j as a person types it, and gives agents %s', async (typed, key) => {
  const view = screen()
  const before = { name: 'work', displayName: 'Garden', enabled: true, open: false }
  view.reply({ configRevision: 1, profiles: [before], tabs: [] })
  await settle()
  const input = view.nodes.get('#name')!
  input.value = ` ${typed} `
  view.nodes.get('#create')!.listeners.get('submit')!({ preventDefault() {} })
  const create = view.packets.at(-1)!
  expect(create.payload).toEqual({ action: 'create-profile', profile: key })
  view.reply({}, undefined, create)
  await settle()
  expect(input.value).toBe('')
  const made = { name: key, enabled: true, open: false }
  view.reply(
    { configRevision: 2, profiles: [before, made], tabs: [] },
    undefined,
    view.packets.at(-1),
  )
  await settle()
  const rename = view.packets.at(-1)!
  expect(rename.payload).toEqual({ action: 'rename-profile', profile: key, newName: typed })
  expect(rename.configRevision).toBe(2)
  view.events.get('pagehide')!({})
})

it.each([
  ['  ', 'Profile name must be 1–60 characters.'],
  ['FERN', 'Another profile already uses that name.'],
])('says at once why %j is no name for a profile', async (typed, message) => {
  const { view } = await profileView()
  const sent = view.packets.length
  view.nodes.get('#name')!.value = typed
  view.nodes.get('#create')!.listeners.get('submit')!({ preventDefault() {} })
  expect(view.nodes.get('#status')!.textContent).toBe(message)
  expect(view.packets).toHaveLength(sent)
  view.events.get('pagehide')!({})
})

type Drawn = {
  textContent: string
  className?: string
  hidden?: boolean
  disabled?: boolean
  value?: string
  children: Drawn[]
  listeners: Map<string, (event: unknown) => void>
}
async function profileView({ configRevision = 1, enabled = true, open = false } = {}) {
  const view = screen()
  const snapshot = {
    configRevision,
    profiles: [{ name: 'fern', enabled, open }],
    tabs: [],
  }
  view.reply(snapshot)
  await settle()
  const row = () => rowAt(view)
  return { view, snapshot, row }
}

function rowAt(view: ReturnType<typeof screen>, index = 0): Drawn {
  return view.nodes.get('#profiles')!.children[index] as unknown as Drawn
}
function detailsOf(row: Drawn): Drawn {
  return row.children.find((child) => child.className === 'profile-details')!
}
function detailPart(row: Drawn, className: string) {
  return detailsOf(row).children.find((child) => child.className === className)
}
function expandedAction(row: () => Drawn, label: string) {
  if (detailsOf(row()).hidden) row().children[0].children[0].listeners.get('click')!({})
  return detailPart(row(), 'profile-actions')!.children.find(
    (child) => child.textContent === label,
  )!
}
function renameEditor(row: Drawn) {
  return detailPart(row, 'profile-rename')!
}

it('offers Close profile in expanded details only for the locally running Chrome', async () => {
  const { view, snapshot, row } = await profileView({ open: true })
  expect(detailsOf(row()).hidden).toBe(true)
  expect(row().children[0].children[2].children.map((button) => button.textContent)).toEqual([
    'On',
    'Open window',
  ])
  expandedAction(row, 'Close profile').listeners.get('click')!({})
  expect(detailsOf(row()).hidden).toBe(false)
  const proposal = view.packets.at(-1)!
  expect(proposal.payload).toEqual({ action: 'close-profile', profile: 'fern' })
  view.reply(undefined, undefined, proposal)
  await settle()
  view.reply(
    { ...snapshot, profiles: [{ ...snapshot.profiles[0], open: false, closeStatus: 'closing' }] },
    undefined,
    view.packets.at(-1),
  )
  await settle()
  expect(row().children[0].children[1].textContent).toBe('Closing…')
  expect(expandedAction(row, 'Close profile').disabled).toBe(true)
  view.tick()
  view.reply(
    {
      ...snapshot,
      profiles: [{ ...snapshot.profiles[0], open: false, canClose: false, inUseIn: 'Other' }],
    },
    undefined,
    view.packets.at(-1),
  )
  await settle()
  expect(row().children[0].children[1].textContent).toBe('In use in Other')
  expect(
    detailPart(row(), 'profile-actions')!.children.map((button) => button.textContent),
  ).toEqual(['Rename', 'Delete'])
  view.events.get('pagehide')!({})
})

it('offers Close and its sign-in hint for a windowless Chrome another Mac workspace owns', async () => {
  const view = screen()
  view.reply({
    configRevision: 1,
    profiles: [{ name: 'fern', open: false, inUseIn: 'Other', canClose: true }],
    tabs: [],
  })
  await settle()
  const row = () => rowAt(view)
  expandedAction(row, 'Close profile').listeners.get('click')!({})
  expect(words(detailsOf(row()))).toContain('May sign you out of some sites.')
  expect(view.packets.at(-1)?.payload).toEqual({ action: 'close-profile', profile: 'fern' })
  view.reply({}, undefined, view.packets.at(-1))
  await settle()
  view.reply(
    {
      configRevision: 2,
      profiles: [
        { name: 'fern', open: false, inUseIn: 'Other', canClose: true, closeStatus: 'unconfirmed' },
      ],
      tabs: [],
    },
    undefined,
    view.packets.at(-1),
  )
  await settle()
  expect(row().children[0].children[1].textContent).toBe("Didn't close.")
  view.events.get('pagehide')!({})
})

it.each(['before', 'after'])('clears a Create refusal after editing %s its reply', async (when) => {
  const { view, snapshot, row } = await profileView()
  const input = view.nodes.get('#name')!
  const status = view.nodes.get('#status')!
  const edit = () => {
    input.value = 'birch'
    input.listeners.get('input')?.({})
  }
  view.nodes.get('#create')!.listeners.get('submit')!({ preventDefault() {} })
  const create = view.packets.at(-1)!
  if (when === 'before') edit()
  const duplicate = 'A profile with that name already exists.'
  view.reply(duplicate, undefined, create, false)
  await settle()
  if (when === 'after') {
    expect(status.textContent).toBe(duplicate)
    edit()
  }
  expect(status.textContent).toBe('Running')
  row().children[0].children[2].children[1].listeners.get('click')!({})
  const open = view.packets.at(-1)!
  expect(open.payload).toEqual({ action: 'open-window', profile: 'fern' })
  view.reply({}, undefined, open)
  await settle()
  view.reply(
    {
      ...snapshot,
      profiles: [{ ...snapshot.profiles[0], open: true }],
    },
    undefined,
    view.packets.at(-1),
  )
  await settle()
  expect(status.textContent).toBe('Window open.')
  expect(input.value).toBe('birch')
  view.events.get('pagehide')!({})
})

it('shows Open window progress and distinguishes refusal from acceptance', async () => {
  const { view, snapshot, row } = await profileView()
  const button = () => row().children[0].children[2].children[1]
  const status = view.nodes.get('#status')!

  button().listeners.get('click')!({})
  expect(button().textContent).toBe('Opening…')
  expect(button()).toMatchObject({ disabled: true })
  expect(status.textContent).toBe('Opening window…')
  const refused = view.packets.at(-1)!
  view.reply('fictional refusal', undefined, refused, false)
  await settle()
  expect(button()).toMatchObject({ disabled: false })
  expect(status.textContent).toBe('Couldn’t confirm the window. Check Chrome.')

  button().listeners.get('click')!({})
  const inUse = view.packets.at(-1)!
  view.reply('The profile is open in another Chrome.', undefined, inUse, false)
  await settle()
  expect(status.textContent).toBe('Profile open elsewhere. Close it there.')

  button().listeners.get('click')!({})
  const ended = view.packets.at(-1)!
  view.reply(
    'browserContext.newPage: Target page, context or browser has been closed',
    undefined,
    ended,
    false,
  )
  await settle()
  expect(status.textContent).toBe('Chrome closed while opening.')

  button().listeners.get('click')!({})
  const accepted = view.packets.at(-1)!
  view.reply({}, undefined, accepted)
  await settle()
  expect(status.textContent).toBe('Window open.')
  expect(button()).toMatchObject({ disabled: false })
  const read = view.packets.at(-1)!
  expect(read.method).toBe('read')
  const opened = { ...snapshot, profiles: [{ ...snapshot.profiles[0], open: true }] }
  view.reply(opened, undefined, read)
  await settle()
  expect(status.textContent).toBe('Window open.')
  view.events.get('pagehide')!({})
})

it('drops "Window open." once a later read shows that window closed', async () => {
  const { view, snapshot, row } = await profileView()
  const status = view.nodes.get('#status')!
  row().children[0].children[2].children[1].listeners.get('click')!({})
  view.reply({}, undefined, view.packets.at(-1))
  await settle()
  expect(status.textContent).toBe('Window open.')
  view.reply(snapshot, undefined, view.packets.at(-1))
  await settle()
  expect(status.textContent).toBe('Running')
  view.events.get('pagehide')!({})
})

it('lets one Open wait at a time, because the app takes one change from this page at once', async () => {
  const view = screen()
  view.reply({
    configRevision: 1,
    profiles: [
      { name: 'fern', enabled: true, open: false },
      { name: 'willow', enabled: true, open: false },
    ],
    tabs: [],
  })
  await settle()
  const buttons = () =>
    view.nodes.get('#profiles')!.children.map((row) => row.children[0].children[2].children[1])
  const status = view.nodes.get('#status')!
  buttons()[0].listeners.get('click')!({})
  const first = view.packets.at(-1)!
  expect(buttons().map((button) => button.disabled)).toEqual([true, true])
  expect(buttons().map((button) => button.textContent)).toEqual(['Opening…', 'Open window'])
  buttons()[1].listeners.get('click')!({})
  expect(view.packets.filter((packet) => packet.method === 'proposeConfig')).toHaveLength(1)

  view.nodes.get('#create')!.listeners.get('submit')!({ preventDefault() {} })
  view.reply('unavailable', undefined, view.packets.at(-1), false)
  await settle()
  view.reply({}, undefined, first)
  await settle()
  expect(status.textContent).toBe('Window open.')
  expect(buttons().map((button) => button.disabled)).toEqual([false, false])
  view.events.get('pagehide')!({})
})

it.each(['rename', 'delete'])('clears old Open window feedback when %s submits', async (action) => {
  const { view, snapshot, row } = await profileView()
  row().children[0].children[2].children[1].listeners.get('click')!({})
  view.reply({}, undefined, view.packets.at(-1))
  await settle()
  view.reply(
    { ...snapshot, profiles: [{ ...snapshot.profiles[0], open: true }] },
    undefined,
    view.packets.at(-1),
  )
  await settle()
  expect(view.nodes.get('#status')!.textContent).toBe('Window open.')

  expandedAction(row, action === 'rename' ? 'Rename' : 'Delete').listeners.get('click')!({})
  if (action === 'rename') {
    renameEditor(row()).children[0].value = 'Garden'
    renameEditor(row()).listeners.get('submit')!({ preventDefault() {} })
  } else {
    detailPart(row(), 'profile-delete-confirmation')!.children[2].listeners.get('click')!({})
  }
  expect(view.nodes.get('#status')!.textContent).toBe('Running')
  view.events.get('pagehide')!({})
})

it('refreshes after an older Create success without clearing a newer attempt at the same name', async () => {
  const { view, snapshot } = await profileView()
  const input = view.nodes.get('#name')!
  const submit = view.nodes.get('#create')!.listeners.get('submit')!
  submit({ preventDefault() {} })
  const older = view.packets.at(-1)!
  input.value = 'birch'
  input.listeners.get('input')!({})
  input.value = 'fern'
  input.listeners.get('input')!({})
  submit({ preventDefault() {} })
  const newer = view.packets.at(-1)!

  view.reply({}, undefined, older)
  await settle()
  expect(input.value).toBe('fern')
  const refresh = view.packets.at(-1)!
  expect(refresh.method).toBe('read')
  view.reply(snapshot, undefined, refresh)
  const duplicate = 'A profile with that name already exists.'
  view.reply(duplicate, undefined, newer, false)
  await settle()
  expect(view.nodes.get('#status')!.textContent).toBe(duplicate)
  expect(input.value).toBe('fern')
  view.events.get('pagehide')!({})
})

const words = (node: Drawn): string[] => [node.textContent, ...node.children.flatMap(words)]
async function settle() {
  await Promise.resolve()
  await Promise.resolve()
}

it('shows a closed window and its workspace reservation together', async () => {
  const view = screen()
  view.reply({
    configRevision: 2,
    profiles: [
      { name: 'fern', enabled: true, shared: true, open: false, reservedIn: 'Alpha' },
      { name: 'willow', enabled: true, shared: true, open: false, inUseIn: 'Beta' },
    ],
    tabs: [],
  })
  await settle()
  const [fern, willow] = view.nodes.get('#profiles')!.children as unknown as Drawn[]
  expect(words(fern)).toContain('Closed')
  expect(words(fern).join(' ')).toContain('Reserved in Alpha')
  expect(words(willow)).toContain('In use in Beta')
  view.events.get('pagehide')!({})
})

it('keeps the plain sharing warning on a folded card and never shows a migration code', async () => {
  const view = screen()
  view.reply({
    configRevision: 2,
    profiles: [
      { name: 'fern', enabled: true, open: false, migration: 'chrome-unknown' },
      { name: 'willow', enabled: true, open: false, migration: 'folder-identity-conflict' },
    ],
    tabs: [{ profile: 'fern', title: 'Fictional', url: 'https://fictional.invalid/' }],
  })
  await settle()
  const [fern, willow] = view.nodes.get('#profiles')!.children as unknown as Drawn[]
  expect(fern.children[1]).toMatchObject({
    className: 'profile-notice',
    textContent:
      "This profile is still only in this workspace because Chrome couldn't be checked. You can keep using it here. We'll try to share it again next time the plugin starts.",
  })
  expect(fern.children.at(-1)).toMatchObject({ className: 'profile-details', hidden: true })
  expect(words(willow)).toContain(
    'This profile is still only in this workspace. You can keep using it here.',
  )
  for (const row of [fern, willow]) {
    expect(words(row).join(' ')).not.toContain('chrome-unknown')
    expect(words(row).join(' ')).not.toContain('folder-identity-conflict')
  }
  view.events.get('pagehide')!({})
})

it('checks a new profile name with the approved words before the person proposes it', async () => {
  const view = screen()
  const snapshot = {
    configRevision: 5,
    profiles: [
      { name: 'fern', displayName: 'Work', enabled: true, open: false },
      { name: 'willow', enabled: true, open: false },
    ],
    tabs: [],
  }
  view.reply(snapshot)
  await settle()
  const rows = () => view.nodes.get('#profiles')!.children as unknown as Drawn[]
  expect(
    rows()[0]
      .children[0].children.slice(0, 2)
      .map((child) => child.textContent),
  ).toEqual(['Work', 'fern'])
  expandedAction(() => rows()[1], 'Rename').listeners.get('click')!({})
  const form = () => renameEditor(rows()[1])
  const input = form().children[0]
  expect(input.value).toBe('willow')
  const save = async (value: string) => {
    input.value = value
    form().listeners.get('submit')!({ preventDefault() {} })
    await settle()
    return form().children[3]?.textContent
  }
  expect(await save('   ')).toBe('Profile name must be 1–60 characters.')
  expect(await save('x'.repeat(61))).toBe('Profile name must be 1–60 characters.')
  expect(await save(' work ')).toBe('Another profile already uses that name.')
  expect(view.packets).toHaveLength(1)
  await save(` ${'🌿'.repeat(60)} `)
  const proposal = view.packets.at(-1)!
  expect(proposal).toMatchObject({
    method: 'proposeConfig',
    payload: { action: 'rename-profile', profile: 'willow', newName: '🌿'.repeat(60) },
    configRevision: 5,
  })
  view.reply(undefined, undefined, proposal, false)
  await settle()
  expect(view.packets.at(-1)?.method).toBe('read')
  view.reply(
    {
      ...snapshot,
      profiles: [snapshot.profiles[0], { ...snapshot.profiles[1], status: 'deleting' }],
    },
    undefined,
    view.packets.at(-1),
  )
  await settle()
  expect(form().children[3].textContent).toBe(
    'This profile is being deleted. Try again after deletion finishes.',
  )
  expect(form().children[1].disabled).toBe(true)
  expect(expandedAction(() => rows()[1], 'Rename').disabled).toBe(true)
  expect(view.packets.filter((packet) => packet.method === 'proposeConfig')).toHaveLength(1)
  view.events.get('pagehide')!({})
})

it('closes the rename field on Escape without proposing anything', async () => {
  const { view, row } = await profileView()
  expandedAction(row, 'Rename').listeners.get('click')!({})
  expect(renameEditor(row()).className).toBe('profile-rename')
  renameEditor(row()).children[0].listeners.get('keydown')!({ key: 'Escape' })
  expect(renameEditor(row())).toBeUndefined()
  expect(view.packets).toHaveLength(1)
  view.events.get('pagehide')!({})
})

it('holds a read that arrives mid-composition and draws it once the word is finished', async () => {
  const { view, snapshot, row } = await profileView()
  expandedAction(row, 'Rename').listeners.get('click')!({})
  const form = renameEditor(row())
  const input = form.children[0]
  view.tick()
  const read = view.packets.at(-1)!
  expect(read.method).toBe('read')
  input.listeners.get('compositionstart')!({})
  view.reply({ ...snapshot, profiles: [{ ...snapshot.profiles[0], open: true }] }, undefined, read)
  await settle()
  expect(renameEditor(row())).toBe(form)
  expect(row().children[0].children[1].textContent).toBe('Closed')
  view.tick()
  expect(view.packets.at(-1)).toBe(read)
  input.listeners.get('compositionend')!({})
  expect(row().children[0].children[1].textContent).toBe('Open')
  expect(renameEditor(row()).children[0]).toBe(input)
  view.events.get('pagehide')!({})
})

it('holds the redraw after a refused rename while the person is composing a word', async () => {
  const { view, snapshot, row } = await profileView()
  expandedAction(row, 'Rename').listeners.get('click')!({})
  const input = renameEditor(row()).children[0]
  input.value = 'Garden'
  renameEditor(row()).listeners.get('submit')!({ preventDefault() {} })
  const form = renameEditor(row())
  input.listeners.get('compositionstart')!({})
  view.reply(undefined, undefined, view.packets.at(-1), false)
  await settle()
  expect(view.packets.at(-1)?.method).toBe('read')
  view.reply(snapshot, undefined, view.packets.at(-1))
  await settle()
  await settle()
  expect(renameEditor(row())).toBe(form)
  expect(form.children).toHaveLength(3)
  input.listeners.get('compositionend')!({})
  expect(renameEditor(row()).children[0]).toBe(input)
  expect(renameEditor(row()).children[3].textContent).toBe('Plugin unavailable. Try again.')
  view.events.get('pagehide')!({})
})

it('turns a profile on here with one switch press, shows it busy, and puts it back on a refusal', async () => {
  const view = screen()
  const snapshot = {
    configRevision: 2,
    profiles: [
      { name: 'fern', displayName: 'Work', shared: true, enabled: false, open: false },
      { name: 'willow', enabled: true, open: false },
    ],
    tabs: [],
  }
  view.reply(snapshot)
  await settle()
  const control = (index: number) =>
    (view.nodes.get('#profiles')!.children as unknown as Drawn[])[index].children[0].children.find(
      (child) => child.className === 'profile-actions',
    )!.children[0] as Drawn & Record<string, unknown>
  expect(control(0)).toMatchObject({
    textContent: 'On here',
    role: 'switch',
    ariaChecked: 'false',
    ariaLabel: 'Work: on here',
  })
  expect(control(0).ariaBusy).toBeUndefined()
  expect(control(1)).toMatchObject({
    textContent: 'On',
    ariaChecked: 'true',
    ariaLabel: 'willow: on',
  })
  control(0).listeners.get('click')!({})
  const proposal = view.packets.at(-1)!
  expect(proposal).toMatchObject({
    method: 'proposeConfig',
    payload: { action: 'set-enabled', profile: 'fern', enabled: true },
    configRevision: 2,
  })
  expect(control(0)).toMatchObject({ ariaChecked: 'true', ariaBusy: 'true', ariaDisabled: 'true' })
  control(0).listeners.get('click')!({})
  view.tick()
  expect(view.packets.filter((packet) => packet.method === 'proposeConfig')).toHaveLength(1)
  expect(view.packets.at(-1)).toBe(proposal)
  view.reply(undefined, undefined, proposal, false)
  await settle()
  expect(control(0)).toMatchObject({ ariaChecked: 'false' })
  expect(control(0).ariaBusy).toBeUndefined()
  expect(view.nodes.get('#status')!.textContent).toBe('Plugin unavailable. Try again.')
  control(0).listeners.get('click')!({})
  const retry = view.packets.at(-1)!
  expect(retry.payload).toEqual({ action: 'set-enabled', profile: 'fern', enabled: true })
  view.reply(undefined, undefined, retry)
  await settle()
  expect(view.packets.at(-1)?.method).toBe('read')
  view.reply(
    { ...snapshot, profiles: [{ ...snapshot.profiles[0], enabled: true }, snapshot.profiles[1]] },
    undefined,
    view.packets.at(-1),
  )
  await settle()
  expect(control(0)).toMatchObject({ ariaChecked: 'true' })
  expect(control(0).ariaBusy).toBeUndefined()
  view.events.get('pagehide')!({})
})

it('holds the switch put-back after a refusal while the person is composing a name', async () => {
  const { view, row } = await profileView()
  const control = () => row().children[0].children[2].children[0] as Drawn & Record<string, unknown>
  control().listeners.get('click')!({})
  const proposal = view.packets.at(-1)!
  expandedAction(row, 'Rename').listeners.get('click')!({})
  const input = renameEditor(row()).children[0]
  input.listeners.get('compositionstart')!({})
  view.reply(undefined, undefined, proposal, false)
  await settle()
  expect(renameEditor(row()).children[0]).toBe(input)
  expect(control()).toMatchObject({ ariaChecked: 'false', ariaBusy: 'true' })
  expect(view.nodes.get('#status')!.textContent).toBe('Plugin unavailable. Try again.')
  input.listeners.get('compositionend')!({})
  expect(renameEditor(row()).children[0]).toBe(input)
  expect(control()).toMatchObject({ ariaChecked: 'true' })
  expect(control().ariaBusy).toBeUndefined()
  expect(view.nodes.get('#status')!.textContent).toBe('Plugin unavailable. Try again.')
  view.events.get('pagehide')!({})
})

it('keeps an accepted switch change on every redraw when the read after it fails', async () => {
  const { view, row } = await profileView({ enabled: false })
  const control = () => row().children[0].children[2].children[0] as Drawn & Record<string, unknown>
  control().listeners.get('click')!({})
  view.reply(undefined, undefined, view.packets.at(-1))
  await settle()
  const read = view.packets.at(-1)!
  expect(read.method).toBe('read')
  expect(control()).toMatchObject({ ariaChecked: 'true' })
  expect(control().ariaBusy).toBeUndefined()
  view.reply(undefined, undefined, read, false)
  await settle()
  expect(view.nodes.get('#status')!.textContent).toBe('Plugin unavailable. Try again.')
  expandedAction(row, 'Rename').listeners.get('click')!({})
  expect(renameEditor(row()).className).toBe('profile-rename')
  expect(control()).toMatchObject({ ariaChecked: 'true' })
  expect(control().ariaBusy).toBeUndefined()
  control().listeners.get('click')!({})
  expect(view.packets.at(-1)).toMatchObject({
    method: 'proposeConfig',
    payload: { action: 'set-enabled', profile: 'fern', enabled: false },
  })
  view.events.get('pagehide')!({})
})

it('lets a later read that lands before the switch is accepted keep its own state', async () => {
  const { view, snapshot, row } = await profileView({ enabled: false })
  const control = () => row().children[0].children[2].children[0] as Drawn & Record<string, unknown>
  control().listeners.get('click')!({})
  const proposal = view.packets.at(-1)!
  expandedAction(row, 'Rename').listeners.get('click')!({})
  renameEditor(row()).children[0].value = 'Garden'
  renameEditor(row()).listeners.get('submit')!({ preventDefault() {} })
  view.reply(undefined, undefined, view.packets.at(-1), false)
  await settle()
  const reread = view.packets.at(-1)!
  expect(reread.method).toBe('read')
  view.reply({ ...snapshot, configRevision: 2 }, undefined, reread)
  await settle()
  expect(control()).toMatchObject({ ariaChecked: 'true', ariaBusy: 'true' })
  view.reply(undefined, undefined, proposal)
  await settle()
  expect(control()).toMatchObject({ ariaChecked: 'false' })
  expect(control().ariaBusy).toBeUndefined()
  expect(view.packets.at(-1)?.method).toBe('read')
  view.events.get('pagehide')!({})
})
