<script setup lang="ts">
import { oneReadAtATime } from '../lib/one-read-at-a-time'
import { useClientProviders } from '../client-provider/injection'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  toRef,
  useId,
  watch,
} from 'vue'
import ConnectionEditor from './ConnectionEditor.vue'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ConnectionKindView, ConnectionView } from '../../../shared/connection-views'
import { useConnectionKinds } from '../composables/useConnectionKinds'
import { statusSaid, takesAKey } from '../lib/connection-kinds'
import { localFormat } from '../../../shared/local-time'
import type { ApiKeyStatus, AuthState } from '../../../shared/runtime-ipc'
import LoadingCards from './LoadingCards.vue'
import ProviderKeyPart from './ProviderKeyPart.vue'
import ServerConnectionPart from './ServerConnectionPart.vue'
import ConnectionSheet from './ConnectionSheet.vue'
import { useKeyConnections } from '../composables/useKeyConnections'
import { useServerConnections } from '../composables/useServerConnections'
import type { useProviderKey } from '../composables/useProviderKey'
import { readableError } from '../lib/session-record'
import { useConnectionUsage } from '../composables/useConnectionUsage'
import { useProviderConnections } from '../composables/useProviderConnections'
import ConnectionActivity from './ConnectionActivity.vue'
import ConnectionAgents from './ConnectionAgents.vue'
import ConnectionStatusBadge from './ConnectionStatusBadge.vue'
import ProgramStandingBadge from './ProgramStandingBadge.vue'
import WorkingCount from './WorkingCount.vue'

const props = defineProps<{
  provider: Provider
  name: string
  signInAuth: AuthState | null
  /** The last working read, drawn for the facts while the newest check could not be had. */
  signInLastUsable?: AuthState | null
  keyStatus: ApiKeyStatus | null
  /** The built-in key's state and actions, which the card's setup reads too. */
  apiKey: ReturnType<typeof useProviderKey>
  loginMoved: number
  /** Hold the list as it is, so a read doesn't redraw what a person is using. */
  keepControls?: boolean
  /** A sign-in or key action is under way. */
  renameOff?: boolean
  /** The program isn't installed here, so only a server can be added yet. */
  missing?: boolean
  installName?: string
}>()
/** A person chose to add the subscription; a key is added here. */
const emit = defineEmits<{
  signIn: []
  listed: [count: number | null]
  serverReadiness: []
}>()
const client = useClientProviders()
const connectionKinds = useConnectionKinds(client)
const heading = useId()
const reading = shallowRef<readonly ConnectionView[] | null>(null)
const failed = shallowRef(false)
const pending = shallowRef(true)
let ticket = 0
let open = true
let stopListening: (() => void) | undefined
const editing = shallowRef<ConnectionView | null>(null)

/** The list keeps what a rename saved, without reading it again. */
function renamed(changed: ProviderConnection): void {
  reading.value =
    reading.value?.map((row) =>
      row.id === changed.id
        ? { ...row, name: changed.name, description: changed.description }
        : row,
    ) ?? null
  editing.value = null
  ticket++
  pending.value = false
}

async function readOnce(): Promise<void> {
  if (!open) return
  const mine = ++ticket
  pending.value = true
  failed.value = false
  try {
    const [ours] = await Promise.all([
      client.connectionViews(props.provider),
      connectionKinds.read(props.provider),
    ])
    if (open && mine === ticket) {
      reading.value =
        keeping.value && reading.value !== null
          ? reading.value.map((row) => ours.find(({ id }) => id === row.id) ?? row)
          : ours
    }
  } catch {
    if (open && mine === ticket) failed.value = true
  } finally {
    if (open && mine === ticket) pending.value = false
  }
}
let read: () => Promise<void>
watch(
  [
    () => props.provider,
    () => props.keyStatus?.set,
    () => props.keyStatus?.setAt,
    () => props.signInAuth?.state === 'usable',
    () => (props.signInAuth?.state === 'usable' ? props.signInAuth.account : undefined),
  ],
  (next, before) => {
    if (before?.[0] !== next[0]) {
      reading.value = null
      editing.value = null
    } else if (!keeping.value) {
      reading.value = null
    }
    ticket++
    const scopedRead = oneReadAtATime(async () => {
      if (read === scopedRead) await readOnce()
    })
    read = scopedRead
    void read()
  },
  { immediate: true },
)
watch(
  () => props.loginMoved,
  () => {
    void read()
  },
)
onMounted(() => {
  stopListening = client.onProvidersChanged((message) => {
    if (message.what === 'connections' && message.provider === props.provider) void read()
  })
})
onBeforeUnmount(() => {
  open = false
  ticket++
  stopListening?.()
})

const builtInKey = computed(() => connectionKinds.builtIn(props.provider, 'api-key') ?? null)
const keys = useKeyConnections(client, {
  provider: () => props.provider,
  name: () => props.name,
  signInAuth: toRef(props, 'signInAuth'),
  builtInKey: () => props.apiKey,
  loginMoved: () => props.loginMoved,
})
const servers = useServerConnections(
  client,
  () => props.provider,
  () => emit('serverReadiness'),
)
/** A drawer of one of the rows is open. */
const drawerOpen = ref(false)
/** Whether the list stays as it is: the card asks, or a person is using one of its rows. */
const keeping = computed(() => props.keepControls || keys.typing.value || drawerOpen.value)
watch(keeping, (active, before) => {
  if (before && !active) void read()
})
const kinds = computed(() => connectionKinds.of(props.provider) ?? [])
const kindOf = (row: ConnectionView): ConnectionKindView | undefined =>
  kinds.value.find((kind) => kind.id === row.kind)
/** Whether the host says this connection's kind offers the action. */
const offers = (row: ConnectionView, action: ConnectionKindView['actions'][number]): boolean =>
  kindOf(row)?.actions.includes(action) === true
const signsIn = (row: ConnectionView): boolean => offers(row, 'sign-in')
/**
 * The host lists the connections that are set up; their kinds say how each is drawn. A server's
 * runs its own program, so it is drawn whether or not this computer has one.
 */
const rows = computed(() =>
  kinds.value.length === 0
    ? []
    : (reading.value ?? []).filter(
        (row) =>
          row.host !== undefined || !(props.missing && (props.signInAuth === null || signsIn(row))),
      ),
)
/** A kind that runs this computer's program can't be added while the program is missing. */
const needsTheProgram = (kind: ConnectionKindView): boolean =>
  props.missing === true && !kind.fields.some(({ name }) => name === 'host')
/** Whether the list, the kinds and the key have answered, so a missing row means not set up. */
const known = computed(
  () =>
    reading.value !== null &&
    kinds.value.length > 0 &&
    props.signInAuth !== null &&
    props.keyStatus !== null,
)
watch(
  rows,
  (listed) => {
    for (const row of listed)
      if (row.host !== undefined) servers.of(row.id)
      else if (!signsIn(row)) keys.of(row.id)
  },
  { immediate: true },
)
/** The kinds a person may add; one the host has not offered yet is only drawn on its rows. */
const offered = computed(() => kinds.value.filter((kind) => kind.offered !== false))
/** No kind offered can be added while the program is missing, a server's included. */
const everyKindNeedsTheProgram = computed(() => offered.value.every(needsTheProgram))
/** A kind that signs in is offered until it is set up; a key can be added again and again. */
const addable = computed(() =>
  offered.value.filter(
    (kind) => takesAKey(kind) || !rows.value.some((row) => row.id === kind.connectionId),
  ),
)
/** A kind with no fields is set up by the program's own sign-in; the others by a form of them. */
const signsInToAdd = (kind: ConnectionKindView) => kind.fields.length === 0
/** The marks a kind's controls carry, and what its first-run tile says. */
const kindMark = (kind: ConnectionKindView) =>
  signsInToAdd(kind) ? 'sign-in' : takesAKey(kind) ? 'api-key' : kind.id
const kindSays = (kind: ConnectionKindView) =>
  signsInToAdd(kind) ? 'Sign in with your account.' : takesAKey(kind) ? 'Paste a key.' : null
const keyKind = computed(() => kinds.value.find(takesAKey))
const menuOpen = ref(false)
const menuRoot = ref<HTMLElement | null>(null)
const menuItems = (): HTMLButtonElement[] => [
  ...(menuRoot.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ??
    []),
]
watch(menuOpen, (open) => open && menuItems()[0]?.focus(), { flush: 'post' })
function menuLeft(event: FocusEvent): void {
  const to = event.relatedTarget
  if (to instanceof Node && !menuRoot.value?.contains(to)) menuOpen.value = false
}
/** The control that adds a connection, wherever the list stands. */
function focusAdd(): void {
  root.value
    ?.querySelector<HTMLElement>('[data-cy="connection-add"], [data-cy^="connection-add-"]')
    ?.focus()
}
function add(kind: ConnectionKindView): void {
  // The sheet gives focus back to what had it: this button outlasts the menu.
  menuRoot.value?.querySelector('button')?.focus()
  menuOpen.value = false
  if (signsInToAdd(kind)) emit('signIn')
  else openSheet(kind)
}

/** The name the add sheet offers, `null` while it is closed. */
const addingAs = ref<string | null>(null)
/** The kind the add sheet is of; the key's while it is not known. */
const addingKind = shallowRef<ConnectionKindView | undefined>(undefined)
const addBusy = ref(false)
const addSaid = ref<{ text: string; summary?: string } | null>(null)
/** Whether the built-in key has no key yet, so the next one added is its. */
const builtInFree = computed(() => props.keyStatus?.set === false)
function openKeySheet(): void {
  openSheet(keyKind.value)
}
function openSheet(kind: ConnectionKindView | undefined): void {
  // A suggestion only: saving checks the name against every record.
  const taken = new Set((reading.value ?? []).map((row) => row.name.toLowerCase()))
  const label = kind?.label ?? 'API key'
  let name = label
  for (let number = 2; taken.has(name.toLowerCase()); number++) name = `${label} ${number}`
  addSaid.value = null
  addingKind.value = kind
  addingAs.value = name
}
function saveNew({ name, values }: { name: string; values: Record<string, string> }): void {
  const kind = addingKind.value
  if (kind === undefined || takesAKey(kind)) {
    const secret = kind?.fields.find((field) => field.secret)?.name ?? 'key'
    void saveNewKey({ name, key: values[secret] ?? '' })
  } else void saveNewServer(name, values.host ?? '')
}
/** Adds a server; its first check, which sets it up, starts as the list shows it. */
async function saveNewServer(name: string, host: string): Promise<void> {
  if (addBusy.value) return
  addBusy.value = true
  addSaid.value = null
  try {
    const added = await client.addServerConnection({ provider: props.provider, name, host })
    addingAs.value = null
    await readOnce()
    chosenId.value = added.id
    await nextTick()
    if (document.activeElement === document.body) focusAdd()
  } catch (error) {
    addSaid.value = { text: readableError(error), summary: "Couldn't save. Try again." }
  } finally {
    addBusy.value = false
  }
}
const couldntSave = (text: string) => ({ text, summary: "Couldn't save the key. Try again." })
/** Saves the key as the built-in connection while that has none, else as a new connection. */
async function saveNewKey({ name, key }: { name: string; key: string }): Promise<void> {
  if (addBusy.value) return
  addBusy.value = true
  addSaid.value = null
  const provider = props.provider
  try {
    // A row holds its name before it is set up, so the records say which names are taken.
    const records = (await client.providerConnections()).filter((row) => row.provider === provider)
    const builtIn = builtInFree.value
      ? records.find((row) => row.id === builtInKey.value)
      : undefined
    // The built-in key is saved before it is renamed, so a taken name is refused before the key is.
    const wanted = name.toLowerCase()
    if (builtIn && records.some((row) => row !== builtIn && row.name.toLowerCase() === wanted)) {
      addSaid.value = { text: 'A connection with this name already exists.' }
      return
    }
    let id: string
    if (builtIn) {
      if (!(await props.apiKey.saveAndCheck(key))) {
        addSaid.value = props.apiKey.keySaid.value
        return
      }
      if (name !== title(builtIn))
        await client.updateProviderConnection({
          provider,
          connectionId: builtIn.id,
          name,
          description: builtIn.description ?? null,
        })
      id = builtIn.id
    } else {
      const added = await client.addProviderConnection({ provider, name, key })
      if ('refused' in added) {
        addSaid.value = couldntSave(`The key wasn’t saved. ${added.refused}`)
        return
      }
      id = added.connection.id
    }
    if (!open) return
    addingAs.value = null
    await readOnce()
    chosenId.value = id
    await nextTick()
    // The tile that opened the sheet is gone once there is a connection.
    if (document.activeElement === document.body) focusAdd()
    // The built-in key was checked as it was saved.
    if (!builtIn) await keys.of(id).apiKey.checkKey()
  } catch (error) {
    addSaid.value = couldntSave(readableError(error))
  } finally {
    addBusy.value = false
  }
}

const root = ref<HTMLElement | null>(null)
// A removed connection takes the button that was pressed with it. The list can empty while it is
// read again, so what left is looked for once the list is back.
let left: string[] = []
watch(
  [rows, known],
  ([now, back], [before]) => {
    const listed = (id: string) => now.some((row) => row.id === id)
    left.push(...before.map(({ id }) => id).filter((id) => !listed(id)))
    if (!back || left.length === 0) return
    const removed = left.some((id) => !listed(id))
    left = []
    if (removed && document.activeElement === document.body) focusAdd()
  },
  { flush: 'post' },
)
defineExpose({ addKey: openKeySheet })
function menuKey(event: KeyboardEvent): void {
  if (!menuOpen.value) return
  const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
  if (by !== 0) {
    event.preventDefault()
    const items = menuItems()
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    // From Add connection itself, Down starts at the first item and Up at the last.
    const next = at < 0 ? (by > 0 ? 0 : items.length - 1) : (at + by + items.length) % items.length
    items[next]?.focus()
    return
  }
  if (event.key !== 'Escape') return
  event.stopPropagation()
  menuOpen.value = false
  menuRoot.value?.querySelector<HTMLButtonElement>('button')?.focus()
}
function outside(event: Event): void {
  if (event.target instanceof Node && !menuRoot.value?.contains(event.target))
    menuOpen.value = false
}
onMounted(() => document.addEventListener('pointerdown', outside))
onBeforeUnmount(() => document.removeEventListener('pointerdown', outside))

const chosenId = ref<string | null>(null)
const selected = computed(
  () => rows.value.find((row) => row.id === chosenId.value) ?? rows.value[0] ?? null,
)

watch(
  // Without the program, nothing signs in here, so the list counts once it is read.
  () => (known.value || (props.missing && reading.value !== null) ? rows.value.length : null),
  (count) => emit('listed', count),
  { immediate: true },
)
const records = useProviderConnections()
const usage = useConnectionUsage(
  undefined,
  () => records.value,
  (provider) => (provider === props.provider ? rows.value.map((row) => row.id) : []),
)
/** A listed connection's agents and limits; none until the running list is read. */
const activity = computed(
  () =>
    new Map(
      usage.groups.value
        .filter((group) => group.provider === props.provider)
        .map((group) => [group.connectionId, group]),
    ),
)
function agentsOpenSay(id: string): string | null {
  const group = activity.value.get(id)
  if (!group) return null
  const open = group.agents.length
  if (open === 0) return 'No agents'
  return `${open} ${open === 1 ? 'agent' : 'agents'}`
}

const savedOn = localFormat({ day: 'numeric', month: 'short' })
const signInExpiryDay = localFormat({ day: 'numeric', month: 'long', year: 'numeric' })
function kindName(row: ConnectionView): string {
  return kindOf(row)?.label ?? ''
}
function title(row: { readonly name: string }): string {
  return row.name.charAt(0).toUpperCase() + row.name.slice(1)
}
/** What is known about a connection; a line the app doesn't report is left out. */
function facts(row: ConnectionView): [string, string][] {
  const said: [string, string][] = [['Kind', kindName(row)]]
  if (row.host !== undefined) return [...said, ['Server', row.host]]
  const read = props.signInAuth?.state === 'unknown' ? props.signInLastUsable : props.signInAuth
  if (!signsIn(row)) {
    const at = keys.of(row.id).apiKey.keyStatus.value?.setAt
    if (at != null) said.push(['Saved', savedOn(at)])
  } else if (read?.state === 'usable') {
    const { plan, account, expiresAt } = read
    if (plan) said.push(['Plan', plan.charAt(0).toUpperCase() + plan.slice(1)])
    if (account) said.push(['Account', account])
    if (expiresAt !== null) said.push(['Until', signInExpiryDay(expiresAt)])
  }
  return said
}
/** The program a server runs, as its last check said it. */
function serverProgram(row: ConnectionView) {
  const said = row.host === undefined ? null : servers.of(row.id).auth.value
  return said?.state === 'usable' || said?.state === 'absent' ? said.serverProgram : undefined
}
function summary(row: ConnectionView): string {
  const [, second] = facts(row)
  if (!second) return kindName(row)
  const [label, value] = second
  return `${kindName(row)} · ${label === 'Plan' ? `${value} plan` : `${label.toLowerCase()} ${value}`}`
}
function status(row: ConnectionView): string {
  const attention = kindOf(row)?.attention
  if (row.host !== undefined) {
    const server = servers.of(row.id)
    return server.authBusy.value === 'checking'
      ? 'Checking…'
      : statusSaid(attention, server.auth.value)
  }
  if (signsIn(row)) return statusSaid(attention, props.signInAuth)
  const connection = keys.of(row.id)
  const key = connection.apiKey.keyStatus.value
  if (key === null) return 'Not checked'
  // A key just added is still being asked of its provider, so nothing is known of it yet.
  if (connection.apiKey.keyChecking.value) return 'Checking…'
  const needs = (state: 'absent' | 'stale') => attention?.[state] ?? 'Not checked'
  // An added connection can be left without its key; Replace key and Remove are there for it.
  if (!key.set) return needs('absent')
  if (key.rejected) return needs('stale')
  if (key.readState === 'unreadable' || key.refusedForBilling !== undefined) return needs('absent')
  return statusSaid(attention, connection.auth())
}
</script>

<template>
  <section
    ref="root"
    class="connections"
    data-cy="provider-connections"
    :aria-labelledby="heading"
    :aria-busy="pending"
  >
    <h3 :id="heading">Connections</h3>
    <slot v-if="!rows.some(signsIn)" name="unlisted" />
    <p v-if="failed" class="note" role="status">Connections could not be read.</p>
    <LoadingCards v-else-if="!known && !props.missing" :count="2" />
    <p v-else-if="pending && editing !== null" class="note" role="status">Reading…</p>

    <div v-if="rows.length > 0" class="split">
      <ul class="rows" :aria-label="`${props.name} connections`">
        <li v-for="row in rows" :key="row.id">
          <button
            type="button"
            class="row"
            data-cy="connection-row"
            :aria-current="selected?.id === row.id"
            @click="chosenId = row.id"
          >
            <span class="row-words">
              <strong>{{ title(row) }}</strong>
              <span class="meta">{{ summary(row) }}</span>
              <span v-if="agentsOpenSay(row.id)" class="meta" data-cy="connection-agents">
                {{ agentsOpenSay(row.id) }}
                <template v-if="activity.get(row.id)!.agents.length > 0">
                  · <WorkingCount :count="activity.get(row.id)!.working.length" />
                </template>
              </span>
            </span>
            <ConnectionStatusBadge :status="status(row)" />
          </button>
        </li>
        <li ref="menuRoot" class="add-anchor" @keydown="menuKey" @focusout="menuLeft">
          <button
            type="button"
            class="row add"
            data-cy="connection-add"
            aria-haspopup="menu"
            :aria-expanded="menuOpen"
            :disabled="props.missing && addable.every(needsTheProgram)"
            @click="menuOpen = !menuOpen"
          >
            + Add connection
          </button>
          <div v-if="menuOpen" class="add-menu" role="menu">
            <button
              v-for="kind in addable"
              :key="kind.id"
              type="button"
              role="menuitem"
              :data-cy="`connection-add-${kindMark(kind)}`"
              :disabled="needsTheProgram(kind)"
              @click="add(kind)"
            >
              {{ kind.label }}
            </button>
            <button type="button" role="menuitem" disabled>Local address · later</button>
          </div>
        </li>
      </ul>

      <!-- Every connection's details share one cell, so opening one moves nothing. -->
      <div class="panes">
        <section
          v-for="row in rows"
          :key="row.id"
          class="pane"
          :class="{ away: selected?.id !== row.id }"
          :inert="selected?.id !== row.id"
          data-cy="provider-connection"
          :data-connection="row.id"
        >
          <div class="about">
            <div class="pane-title">
              <strong>{{ title(row) }}</strong>
              <ConnectionStatusBadge :status="status(row)" data-cy="connection-status" />
            </div>
            <!-- Right under the status, so why and what to run show without scrolling. -->
            <ServerConnectionPart
              v-if="row.host !== undefined"
              :connection="row"
              :actions="kindOf(row)?.actions ?? []"
              :access="servers.of(row.id)"
              half="said"
            />
            <dl class="facts">
              <div v-for="[label, value] in facts(row)" :key="label">
                <dt>{{ label }}</dt>
                <dd>{{ value }}</dd>
              </div>
              <div v-if="serverProgram(row)" data-cy="server-program">
                <dt>Version</dt>
                <dd>
                  {{ serverProgram(row)!.version }}
                  <ProgramStandingBadge :standing="serverProgram(row)!.standing" />
                </dd>
              </div>
            </dl>
            <p v-if="row.description" class="meta">{{ row.description }}</p>
            <div class="models">
              <slot
                name="models"
                :connection-id="row.id"
                :connection-name="title(row)"
                :on-a-server="row.host !== undefined"
                :ready="status(row) === 'Ready'"
                :drawer="(open: boolean) => (drawerOpen = open)"
              />
            </div>
          </div>
          <div class="side" :class="{ bare: !offers(row, 'sign-in') }">
            <ConnectionActivity :group="activity.get(row.id)" :clock="usage.clock.value" />
            <div class="agents" data-cy="connection-working">
              <ConnectionAgents
                :agents="activity.get(row.id)?.agents"
                :connection-name="title(row)"
                :provider-name="props.name"
                @drawer="(open) => (drawerOpen = open)"
              />
            </div>
          </div>
          <div class="pane-actions">
            <template v-if="offers(row, 'sign-in')">
              <slot name="sign-in" :stop-shown="activity.get(row.id)?.atItsLimit ?? null" />
              <button
                v-if="offers(row, 'rename')"
                type="button"
                class="bb-button"
                data-cy="connection-edit"
                :disabled="props.renameOff"
                @click="editing = row"
              >
                Rename
              </button>
            </template>
            <ServerConnectionPart
              v-else-if="row.host !== undefined"
              :connection="row"
              :actions="kindOf(row)?.actions ?? []"
              :access="servers.of(row.id)"
              half="actions"
            >
              <button
                v-if="offers(row, 'rename')"
                type="button"
                data-cy="connection-edit"
                :disabled="props.renameOff"
                @click="editing = row"
              >
                Rename
              </button>
            </ServerConnectionPart>
            <ProviderKeyPart
              v-else-if="offers(row, 'replace-key') && !props.missing"
              class="key-controls"
              :name="props.name"
              :connection-name="title(row)"
              :api-key="keys.of(row.id).apiKey"
            >
              <button
                v-if="offers(row, 'rename')"
                type="button"
                data-cy="connection-edit"
                :disabled="props.renameOff"
                @click="editing = row"
              >
                Rename
              </button>
            </ProviderKeyPart>
          </div>
        </section>
      </div>
    </div>

    <div v-else-if="known || props.missing" class="empty" data-cy="connections-empty">
      <p class="empty-says">
        {{
          props.missing && everyKindNeedsTheProgram
            ? `Install ${props.installName ?? props.name} first, then add a connection.`
            : 'No connections yet. Add one to start.'
        }}
      </p>
      <div class="choices">
        <button
          v-for="kind in offered"
          :key="kind.id"
          type="button"
          class="choice"
          :data-cy="`connection-add-${kindMark(kind)}`"
          :disabled="needsTheProgram(kind)"
          @click="add(kind)"
        >
          <strong>+ {{ kind.label }}</strong>
          <!-- Beside a server that can be added, each kind that can't says why. -->
          <span v-if="needsTheProgram(kind) && !everyKindNeedsTheProgram"
            >Install {{ props.installName ?? props.name }} first.</span
          >
          <span v-else-if="kindSays(kind)">{{ kindSays(kind) }}</span>
        </button>
        <button type="button" class="choice" disabled>
          <strong>Local address</strong>
          <span>Later.</span>
        </button>
      </div>
    </div>
    <ConnectionSheet
      v-if="addingAs !== null"
      title="Add connection"
      :subtitle="`${props.name} · ${addingKind?.label ?? ''}`"
      :name="props.name"
      :fields="addingKind?.fields"
      :note="addingKind?.note"
      :help="addingKind?.help"
      :suggested-name="addingAs"
      :check-spends="
        addingKind === undefined || takesAKey(addingKind)
          ? props.apiKey.checkSpends.value
          : undefined
      "
      :busy="addBusy"
      :said="addSaid"
      @save="saveNew"
      @close="addingAs = null"
    />
    <ConnectionEditor
      v-if="editing"
      :connection="editing"
      :provider-name="props.name"
      :kind-name="kindName(editing)"
      @saved="renamed"
      @close="editing = null"
    />
  </section>
</template>

<style scoped>
.connections {
  color: var(--text);
}
h3 {
  margin: 0 0 var(--space-4);
  color: var(--faint);
  font-size: var(--type-caption);
  font-weight: var(--fw-semibold);
  letter-spacing: var(--tracking-label);
  text-transform: uppercase;
}
.split {
  display: grid;
  grid-template-columns: minmax(0, 280px) minmax(0, 1fr);
  gap: var(--space-6);
  align-items: stretch;
}
.rows {
  display: grid;
  align-content: start;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  padding: var(--space-4) var(--space-5);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-md);
  background: var(--panel-2);
  color: var(--text);
  text-align: left;
}
.row[aria-current='true'] {
  border-color: var(--accent-border);
  background: var(--accent-fill);
}
.row.add {
  border-style: dashed;
  border-color: var(--accent-border);
  background: transparent;
  color: var(--accent-text);
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
}
.row-words {
  display: grid;
  min-width: 0;
  flex: 1;
  gap: var(--space-1);
}
.add-anchor {
  position: relative;
}
.add-menu {
  position: absolute;
  left: 0;
  top: calc(100% + var(--space-2));
  z-index: 3;
  display: grid;
  min-width: 13rem;
  padding: var(--space-3);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-card);
  background: var(--panel);
  box-shadow: var(--shadow);
}
.add-menu button {
  border: 0;
  background: transparent;
  color: var(--text);
  padding: var(--space-4) var(--space-6);
  text-align: left;
  white-space: nowrap;
}
.add-menu button:disabled {
  color: var(--faint);
}
.panes {
  display: grid;
  min-width: 0;
}
.pane {
  grid-area: 1 / 1;
  display: grid;
  grid-template-columns: minmax(0, 4fr) minmax(0, 7fr);
  grid-template-rows: 1fr auto;
  gap: var(--space-5) var(--space-8);
  min-width: 0;
  padding: var(--space-6) var(--space-8) var(--space-5);
  border: var(--border-width) solid var(--accent-border);
  border-radius: var(--radius-md);
  background: var(--panel);
}
.pane.away {
  visibility: hidden;
}
.about,
.side {
  min-width: 0;
}
.models {
  margin-top: var(--space-6);
  padding-top: var(--space-5);
  border-top: var(--border-width) solid var(--line);
}
/* A set height, so usage arriving or going takes room from the agents and moves nothing. A
   connection whose kind has no sign-in holds no room for usage, from the first draw. That stands in
   for "reports no usage" today (a key); a kind that gains usage windows must hold the room too. */
.agents {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
  margin-top: var(--space-5);
}
.side {
  display: flex;
  flex-direction: column;
  height: calc(max(22em, 100vh - 53em) + 13em);
  padding-left: var(--space-8);
  border-left: var(--border-width) solid var(--line);
  font-size: var(--type-caption);
}
.side.bare {
  height: auto;
}
.side.bare .agents {
  flex: none;
  height: max(22em, 100vh - 53em);
}
.pane-title {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  margin-bottom: var(--space-4);
}
.pane-title strong {
  font-size: var(--type-reading);
}
/* Room for four facts, so what follows starts in one place on every connection. */
.facts {
  display: grid;
  align-content: start;
  min-height: 7em;
  gap: var(--space-2);
  margin: 0;
  font-size: var(--type-small);
}
.facts div {
  display: grid;
  grid-template-columns: 5.5rem minmax(0, 1fr);
  align-items: baseline;
  gap: var(--space-4);
}
dt {
  color: var(--faint);
  font-size: var(--type-caption);
  letter-spacing: var(--tracking-label);
  text-transform: uppercase;
}
dd {
  margin: 0;
  font-size: var(--type-small);
  overflow-wrap: anywhere;
}
.pane-actions {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--space-3);
  padding-top: var(--space-5);
  border-top: var(--border-width) solid var(--line);
}
.pane-actions > :deep(p),
.pane-actions > .key-controls,
.pane-actions > :deep(.card-section) {
  flex: 1 1 100%;
}
/* Sized to its buttons, so Rename joins their row where it fits. */
.pane-actions > :deep(.connection-details:not(.key-controls)) {
  flex: 0 1 auto;
  min-width: 0;
}
strong {
  min-width: 0;
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
  overflow-wrap: anywhere;
}
.meta,
.note,
.empty-says {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
  line-height: var(--leading-normal);
  overflow-wrap: anywhere;
}
.note {
  margin-top: var(--space-4);
}
.empty-says {
  margin-bottom: var(--space-5);
  font-size: var(--type-small);
}
.choices {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-5);
}
.choice {
  display: grid;
  align-content: start;
  gap: var(--space-2);
  padding: var(--space-6) var(--space-8);
  border: var(--border-width) solid var(--accent-border-weak);
  border-radius: var(--radius-md);
  background: var(--accent-fill);
  color: var(--text);
  text-align: left;
}
.choice strong {
  color: var(--accent-text);
}
.choice:disabled {
  border-style: dashed;
  border-color: var(--line-strong);
  background: transparent;
}
.choice:disabled strong,
.choice:disabled span {
  color: var(--faint);
}
@container (max-width: 780px) {
  .split {
    grid-template-columns: minmax(0, 252px) minmax(0, 1fr);
    gap: var(--space-4);
  }
}
@container (max-width: 940px) {
  .pane {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto 1fr auto;
  }
  .facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    min-height: 3.5em;
  }
  .side {
    height: calc(max(22em, 100vh - 70em) + 13em);
    padding-left: 0;
    padding-top: var(--space-5);
    border-left: 0;
    border-top: var(--border-width) solid var(--line);
  }
  .side.bare {
    height: auto;
  }
  .side.bare .agents {
    height: max(22em, 100vh - 70em);
  }
}
</style>
