import { writeAtomicallySync } from '../../shared/atomic-file.js'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ConversationContext } from '../../shared/conversation-messages.js'

interface Permissions {
  /** Agents may read all chats, messages, contacts and media. Off until the person turns it on. */
  read: boolean
  /** Groups agents may read and send to, even while global reading is off, by group id. */
  writable: readonly string[]
}
interface Settings extends Permissions {
  /** Messages agents send begin with 🤖. Shared by all workspaces. */
  prefix: boolean
}
interface GroupSubscription extends ConversationContext {
  id: string
  group: string
  cursor: number
}
interface StoredSettings extends Settings {
  workspaces: Readonly<Record<string, Permissions>>
  subscriptions: readonly GroupSubscription[]
}
export function canReadChat(settings: Permissions, chat: string): boolean {
  return settings.read || settings.writable.includes(chat)
}
export const GROUP_ID = /^[0-9]{5,40}(?:-[0-9]{1,20})?@g\.us$/
const MAX_GROUPS = 1024
const DEFAULTS: StoredSettings = Object.freeze({
  read: false,
  prefix: true,
  writable: Object.freeze([]),
  workspaces: Object.freeze({}),
  subscriptions: Object.freeze([]),
})

function parsePermissions(input: unknown): Permissions {
  const value = input as Partial<Record<keyof Permissions, unknown>> | null
  if (
    typeof value?.read !== 'boolean' ||
    !Array.isArray(value.writable) ||
    value.writable.length > MAX_GROUPS ||
    !value.writable.every((one): one is string => typeof one === 'string' && GROUP_ID.test(one))
  )
    throw new Error('settings')
  return { read: value.read, writable: [...new Set(value.writable)] }
}

/** Unconfigured workspaces use the shared choices that older apps still edit. */
function permissionsFor(
  settings: Omit<StoredSettings, 'subscriptions'>,
  workspace?: string,
): Permissions {
  return workspace !== undefined && Object.hasOwn(settings.workspaces, workspace)
    ? settings.workspaces[workspace]
    : settings
}

function parse(text: string): StoredSettings {
  const value = JSON.parse(text) as Partial<Record<keyof StoredSettings, unknown>>
  if (typeof value?.prefix !== 'boolean') throw new Error('settings')
  const scopes = value.workspaces === undefined ? {} : value.workspaces
  if (!scopes || typeof scopes !== 'object' || Array.isArray(scopes)) throw new Error('settings')
  const settings = {
    ...parsePermissions(value),
    prefix: value.prefix,
    workspaces: Object.fromEntries(
      Object.entries(scopes).map(([workspace, access]) => [workspace, parsePermissions(access)]),
    ),
  }
  const subscriptions = Array.isArray(value.subscriptions)
    ? value.subscriptions.filter(
        (one): one is GroupSubscription =>
          one &&
          typeof one.id === 'string' &&
          typeof one.workspace === 'string' &&
          typeof one.conversation === 'string' &&
          typeof one.label === 'string' &&
          typeof one.group === 'string' &&
          GROUP_ID.test(one.group) &&
          Number.isSafeInteger(one.cursor) &&
          one.cursor >= 0 &&
          canReadChat(permissionsFor(settings, one.workspace), one.group),
      )
    : []
  return { ...settings, subscriptions }
}

/** Settings actions also cancel an unfinished subscribe for the same group/conversation. */
type SubscriptionCancellation = (group: string, caller: ConversationContext) => boolean
export interface SettingsStore {
  get(workspace?: string): Settings
  setRead(on: boolean, workspace?: string): void
  setPrefix(on: boolean): void
  setWritable(group: string, on: boolean, workspace?: string): void
  /** A new link starts with no group writable: group ids belong to the account that was linked. */
  forgetGroups(): void
  subscriptions(): readonly GroupSubscription[]
  subscribeGroup(group: string, caller: ConversationContext, cursor: number): GroupSubscription
  unsubscribeGroup(group: string, caller: ConversationContext): void
  advanceSubscription(id: string, cursor: number): void
  onChange(listener: (cancellation?: SubscriptionCancellation) => void): () => void
}

/** settings.json in the plugin's private root. A missing or damaged file means the defaults. */
export function createSettingsStore(home: string): SettingsStore {
  const file = path.join(home, 'settings.json')
  let current: StoredSettings
  try {
    current = parse(fs.readFileSync(file, 'utf8'))
  } catch {
    current = DEFAULTS
  }
  const listeners = new Set<(cancellation?: SubscriptionCancellation) => void>()
  const view = (workspace?: string): Settings => {
    const { read, writable } = permissionsFor(current, workspace)
    return { read, writable, prefix: current.prefix }
  }
  const save = (
    next: StoredSettings,
    notify = true,
    cancellation?: SubscriptionCancellation,
  ): void => {
    writeAtomicallySync(file, JSON.stringify(next) + '\n')
    current = next
    if (notify) for (const listener of listeners) listener(cancellation)
  }
  const updatePermissions = (
    workspace: string | undefined,
    permissions: Permissions,
    cancelGroup?: (group: string) => boolean,
  ): void => {
    const next =
      workspace === undefined
        ? { ...current, ...permissions }
        : { ...current, workspaces: { ...current.workspaces, [workspace]: permissions } }
    const cancel: SubscriptionCancellation | undefined =
      cancelGroup &&
      ((group, caller) =>
        (workspace === undefined
          ? !Object.hasOwn(next.workspaces, caller.workspace)
          : caller.workspace === workspace) && cancelGroup(group))
    if (cancel) next.subscriptions = next.subscriptions.filter((one) => !cancel(one.group, one))
    save(next, true, cancel)
  }
  return {
    get: view,
    setRead(on, workspace) {
      const { writable } = view(workspace)
      const next = { read: on, writable }
      updatePermissions(workspace, next, on ? undefined : (group) => !canReadChat(next, group))
    },
    setPrefix: (on) => save({ ...current, prefix: on }, false),
    setWritable(group, on, workspace) {
      if (!GROUP_ID.test(group)) throw new Error('group')
      const { read, writable } = view(workspace)
      const rest = writable.filter((one) => one !== group)
      if (on && rest.length >= MAX_GROUPS) throw new Error('group')
      updatePermissions(
        workspace,
        { read, writable: on ? [...rest, group] : rest },
        on ? undefined : (one) => one === group,
      )
    },
    forgetGroups() {
      const workspaces = Object.fromEntries(
        Object.entries(current.workspaces).map(([workspace, { read }]) => [
          workspace,
          { read, writable: [] },
        ]),
      )
      save({ ...current, writable: [], workspaces, subscriptions: [] }, true, () => true)
    },
    subscriptions: () => current.subscriptions,
    subscribeGroup(group, caller, cursor) {
      const found = current.subscriptions.find(
        (one) =>
          one.group === group &&
          one.workspace === caller.workspace &&
          one.conversation === caller.conversation,
      )
      if (found) return found
      const subscription = { ...caller, group, cursor, id: randomUUID() }
      save({ ...current, subscriptions: [...current.subscriptions, subscription] })
      return subscription
    },
    unsubscribeGroup(group, caller) {
      const cancel: SubscriptionCancellation = (subGroup, from) =>
        subGroup === group &&
        from.workspace === caller.workspace &&
        from.conversation === caller.conversation
      save(
        {
          ...current,
          subscriptions: current.subscriptions.filter((one) => !cancel(one.group, one)),
        },
        true,
        cancel,
      )
    },
    advanceSubscription(id, cursor) {
      if (!current.subscriptions.some((one) => one.id === id && one.cursor < cursor)) return
      save(
        {
          ...current,
          subscriptions: current.subscriptions.map((one) =>
            one.id === id ? { ...one, cursor } : one,
          ),
        },
        false,
      )
    },
    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
