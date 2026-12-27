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
import { onAServer, type Provider, type ProviderConnection } from '@brobot2/shared'
import type { ConnectionKindView, ConnectionView } from '../../../shared/connection-views'
import { useConnectionKinds } from '../composables/useConnectionKinds'
import { kindMark, kindSays, runsOnSignIn, statusSaid, takesAKey } from '../lib/connection-kinds'
import { savedAddress } from '../lib/saved-address'
import { localFormat } from '../../../shared/local-time'
import type { ApiKeyStatus, AuthState, ProviderProgramNow } from '../../../shared/runtime-ipc'
import LoadingCards from './LoadingCards.vue'
import ProviderKeyPart from './ProviderKeyPart.vue'
import ServerConnectionPart from './ServerConnectionPart.vue'
import ConnectionSheet from './ConnectionSheet.vue'
import { useAddConnection } from '../composables/useAddConnection'
import { useKeyConnections } from '../composables/useKeyConnections'
import { useServerConnections } from '../composables/useServerConnections'
import type { useProviderKey } from '../composables/useProviderKey'
import { useConnectionUsage } from '../composables/useConnectionUsage'
import { useProviderConnections } from '../composables/useProviderConnections'
import ConnectionActivity from './ConnectionActivity.vue'
import PreviousAccount from './PreviousAccount.vue'
import ConnectionAgents from './ConnectionAgents.vue'
import ConnectionStatusBadge from './ConnectionStatusBadge.vue'
import ErrorDetails from './ErrorDetails.vue'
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
  /** Its last start on this computer failed. */
  didNotStart?: ProviderProgramNow['didNotStart']
  installName?: string
}>()
/** A person chose to add the subscription; a key is added here. */
const emit = defineEmits<{
  signIn: []
  listed: [count: number | null]
  serverReadiness: []
  /** A key was checked again, and its program with it. */
  checkProgram: [connectionId: string]
}>()
const client = useClientProviders()
const connectionKinds = useConnectionKinds(client)
const heading = useId()
const reading = shallowRef<readonly ConnectionView[] | null>(null)
const failed = shallowRef(false)
const pending = shallowRef(true)
/** This computer's key or sign-in changed, so their rows are out until the next read. */
const moved = shallowRef(false)
let ticket = 0
let open = true
let stopListening: (() => void) | undefined
const editing = shallowRef<ConnectionView | null>(null)

/** The list keeps what an edit saved, without reading it again. */
function renamed(changed: ProviderConnection): void {
  const { baseUrl, sshHost } = changed
  const otherAddress =
    editing.value?.fields?.baseUrl !== baseUrl ||
    (editing.value?.host ?? null) !== (sshHost ?? null)
  reading.value =
    reading.value?.map((row) =>
      row.id === changed.id
        ? {
            ...row,
            name: changed.name,
            description: changed.description,
            ...(baseUrl === undefined ? {} : { fields: { ...row.fields, baseUrl } }),
            ...(sshHost == null ? {} : { host: sshHost }),
          }
        : row,
    ) ?? null
  // What the last check said was of the old address.
  if (otherAddress && editing.value)
    void (checkedAlone(editing.value)
      ? servers.of(changed.id).check()
      : keys.of(changed.id).apiKey.checkKey())
  editing.value = null
  ticket++
  pending.value = false
  // Unless rows are out: the read just passed over was to bring them back.
  if (moved.value) void read()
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
        keeping.value && reading.value !== null && !moved.value
          ? reading.value.map((row) => ours.find(({ id }) => id === row.id) ?? row)
          : ours
      servers.keepOnly(reading.value)
      moved.value = false
    }
  } catch {
    if (open && mine === ticket) failed.value = true
  } finally {
    if (open && mine === ticket) pending.value = false
  }
}
type Known = readonly [unknown, boolean?, (number | null)?, (boolean | null)?, string?]
/** Whether the key or the sign-in is another one; a first answer only says which one it is. */
const changed = (next: Known, before: Known): boolean =>
  (before[1] !== undefined && (next[1] !== before[1] || next[2] !== before[2])) ||
  (before[3] !== null && (next[3] !== before[3] || next[4] !== before[4]))
let read: () => Promise<void>
watch(
  [
    () => props.provider,
    () => props.keyStatus?.set,
    () => props.keyStatus?.setAt,
    () => props.signInAuth && props.signInAuth.state === 'usable',
    () => (props.signInAuth?.state === 'usable' ? props.signInAuth.account : undefined),
  ],
  (next, before) => {
    if (before?.[0] !== next[0]) {
      reading.value = null
      editing.value = null
      moved.value = false
    } else if (!keeping.value && changed(next, before)) {
      // A server has a sign-in of its own, so its row stays, with what a person opened in it.
      const staying = reading.value?.filter(checkedAlone) ?? []
      reading.value = staying.length > 0 ? staying : null
      moved.value = true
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
/** Checked on its own: no sign-in to run here and no key to replace, as on a server. */
const checkedAlone = (row: ConnectionView): boolean =>
  offers(row, 'check') && !signsIn(row) && !offers(row, 'replace-key')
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
/** As {@link known}, and nothing is out of the list for the next read. */
const settled = computed(() => known.value && !moved.value)
watch(
  rows,
  (listed) => {
    for (const row of listed)
      if (checkedAlone(row)) servers.of(row.id)
      else if (!signsIn(row)) keys.of(row.id)
  },
  { immediate: true },
)
/** No kind can be added while the program is missing, a server's included. */
const everyKindNeedsTheProgram = computed(() => kinds.value.every(needsTheProgram))
/** The entry for a local address to come, until a kind takes a model's address. */
const localLater = computed(
  () => !kinds.value.some((kind) => kind.fields.some((field) => field.name === 'baseUrl')),
)
/** A kind that signs in is offered until it is set up; a key can be added again and again. */
const addable = computed(() =>
  kinds.value.filter(
    (kind) =>
      takesAKey(kind) || (!moved.value && !rows.value.some((row) => row.id === kind.connectionId)),
  ),
)
const keyKind = computed(() => kinds.value.find(takesAKey))
const menuOpen = ref(false)
const menuRoot = ref<HTMLElement | null>(null)
const menuItems = (): HTMLButtonElement[] => [
  ...(menuRoot.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ??
    []),
]
watch(
  menuOpen,
  (open) => {
    if (!open) return
    menuItems()[0]?.focus()
    // Focus brings only the first choice into view; low in a small window the rest stay hidden.
    menuRoot.value?.querySelector('[role="menu"]')?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)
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
  if (runsOnSignIn(kind)) emit('signIn')
  else openSheet(kind)
}

const { addingAs, addingKind, addBusy, addSaid, checksAKey, openSheet, saveNew } = useAddConnection(
  client,
  {
    provider: () => props.provider,
    listed: () => reading.value ?? [],
    builtInKey: () => builtInKey.value,
    keyKind: async () => {
      await connectionKinds.read(props.provider)
      return keyKind.value
    },
    builtInFree: () => props.keyStatus?.set === false,
    apiKey: () => props.apiKey,
    keyOf: (id) => keys.of(id).apiKey,
    titleOf: title,
    added: showAdded,
    open: () => open,
  },
)
/** The sheet asks for what the key's kind takes, so it waits for kinds still being read. */
function openKeySheet(): void {
  const open = () => openSheet(keyKind.value)
  if (connectionKinds.of(props.provider) !== null) open()
  else void connectionKinds.read(props.provider).then(open, open)
}
/** Shows the connection just added, whose row the list's own first check starts from. */
async function showAdded(id: string): Promise<void> {
  await readOnce()
  chosenId.value = id
  await nextTick()
  // The tile that opened the sheet is gone once there is a connection.
  if (document.activeElement === document.body) focusAdd()
}

const root = ref<HTMLElement | null>(null)
// A removed connection takes the button that was pressed with it. The list can empty while it is
// read again, so what left is looked for once the list is back.
let left: string[] = []
watch(
  [rows, settled],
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
  () => (settled.value || (props.missing && reading.value !== null) ? rows.value.length : null),
  (count) => emit('listed', count),
  { immediate: true },
)
const records = useProviderConnections()
/** The provider's connections on servers, as recorded: they stay while the list is read again. */
const onServers = computed(() =>
  records.value.filter((one) => one.enabled && one.provider === props.provider && onAServer(one)),
)
defineExpose({ addKey: openKeySheet, onServers })
const usage = useConnectionUsage(
  undefined,
  () => records.value,
  (provider) => (provider === props.provider ? rows.value : []),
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
  const address = row.fields?.baseUrl
  if (address) said.push([addressLabel(row), address])
  if (checkedAlone(row)) return said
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
const addressLabel = (row: ConnectionView): string => addressOf(row)?.label ?? 'Address'
const addressOf = (row: ConnectionView) => savedAddress(row, kindOf(row))
/** A saved address is changed where the name is, so the button says more than Rename there. */
const editSays = (row: ConnectionView): string => (addressOf(row) ? 'Edit' : 'Rename')
function summary(row: ConnectionView): string {
  if (row.fields?.baseUrl) return `${kindName(row)} · ${row.fields.baseUrl}`
  const [, second] = facts(row)
  if (!second) return kindName(row)
  const [label, value] = second
  return `${kindName(row)} · ${label === 'Plan' ? `${value} plan` : `${label.toLowerCase()} ${value}`}`
}
/** Signed in, and yet the program on this computer did not start the last time. */
const cannotStart = (row: ConnectionView): boolean =>
  props.didNotStart !== undefined && row.host === undefined && status(row) === 'Ready'
const standing = (row: ConnectionView): string => (cannotStart(row) ? "Can't start" : status(row))
function status(row: ConnectionView): string {
  const attention = kindOf(row)?.attention
  if (checkedAlone(row)) {
    const own = servers.of(row.id)
    return own.authBusy.value === 'checking' ? 'Checking…' : statusSaid(attention, own.auth.value)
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
    <LoadingCards v-else-if="!known && !props.missing && rows.length === 0" :count="2" />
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
            <ConnectionStatusBadge :status="standing(row)" />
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
            <button v-if="localLater" type="button" role="menuitem" disabled>
              Local address · later
            </button>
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
              <ConnectionStatusBadge :status="standing(row)" data-cy="connection-status" />
            </div>
            <div v-if="props.didNotStart && cannotStart(row)" class="did-not-start">
              <p class="line" data-cy="provider-did-not-start">{{ props.didNotStart.said }}</p>
              <ErrorDetails v-if="props.didNotStart.printed" :detail="props.didNotStart.printed" />
            </div>
            <!-- Right under the status, so why and what to run show without scrolling. -->
            <ServerConnectionPart
              v-if="checkedAlone(row)"
              :connection="row"
              :actions="kindOf(row)?.actions ?? []"
              :help="kindOf(row)?.help"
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
            <PreviousAccount
              :agents="
                (activity.get(row.id)?.agents ?? []).filter((one) => one.onThePreviousAccount)
              "
              provider="Claude"
            />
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
                {{ editSays(row) }}
              </button>
            </template>
            <ServerConnectionPart
              v-else-if="checkedAlone(row)"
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
                {{ editSays(row) }}
              </button>
            </ServerConnectionPart>
            <ProviderKeyPart
              v-else-if="offers(row, 'replace-key') && !props.missing"
              class="key-controls"
              :name="props.name"
              :connection-name="title(row)"
              :api-key="keys.of(row.id).apiKey"
              :kind="kindOf(row)"
              @checked="emit('checkProgram', row.id)"
            >
              <button
                v-if="offers(row, 'rename')"
                type="button"
                data-cy="connection-edit"
                :disabled="props.renameOff"
                @click="editing = row"
              >
                {{ editSays(row) }}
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
          v-for="kind in kinds"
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
        <button v-if="localLater" type="button" class="choice" disabled>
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
      :check-spends="checksAKey ? props.apiKey.checkSpends.value : undefined"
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
      :address="addressOf(editing)"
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
.did-not-start {
  margin-bottom: var(--space-8);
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
  .pane:has(> .side:not(.bare)) {
    grid-template-rows: auto auto 1fr;
    reading-flow: grid-rows;
  }
  .pane:has(> .side:not(.bare)) > .pane-actions {
    grid-row: 2;
  }
  .facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    min-height: 3.5em;
  }
  .side {
    height: calc(max(22em, 100vh - 70em) + 13em);
    padding: var(--space-5) 0 0;
    border-left: 0;
    border-top: var(--border-width) solid var(--line);
  }
  .side.bare .agents {
    height: max(22em, 100vh - 70em);
  }
}
</style>
