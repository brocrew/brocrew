import { writeAtomicallySync } from '../../shared/atomic-file.js'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ConversationContext } from '../../shared/conversation-messages.js'

/** What the person chose on the settings page. Every choice applies to all agents. */
interface Settings {
  /** Agents may read all chats, messages, contacts and media. Off until the person turns it on. */
  read: boolean
  /** Messages agents send begin with 🤖. */
  prefix: boolean
  /** Groups agents may read and send to, even while global reading is off, by group id. */
  writable: readonly string[]
}
export interface GroupSubscription extends ConversationContext {
  id: string
  group: string
  cursor: number
}
interface StoredSettings extends Settings {
  subscriptions: readonly GroupSubscription[]
}
export function canReadChat(settings: Settings, chat: string): boolean {
  return settings.read || settings.writable.includes(chat)
}
export const GROUP_ID = /^[0-9]{5,40}(?:-[0-9]{1,20})?@g\.us$/
const MAX_GROUPS = 1024
const DEFAULTS: StoredSettings = Object.freeze({
  read: false,
  prefix: true,
  writable: Object.freeze([]),
  subscriptions: Object.freeze([]),
})

function parse(text: string): StoredSettings {
  const value = JSON.parse(text) as Partial<Record<keyof StoredSettings, unknown>>
  if (
    typeof value?.read !== 'boolean' ||
    typeof value.prefix !== 'boolean' ||
    !Array.isArray(value.writable) ||
    value.writable.length > MAX_GROUPS ||
    !value.writable.every((one) => typeof one === 'string' && GROUP_ID.test(one))
  )
    throw new Error('settings')
  const settings = {
    read: value.read,
    prefix: value.prefix,
    writable: [...new Set(value.writable)] as string[],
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
          canReadChat(settings, one.group),
      )
    : []
  return { ...settings, subscriptions }
}

/** Settings actions also cancel an unfinished subscribe for the same group/conversation. */
export type SubscriptionCancellation =
  'all' | 'unreadable' | { group: string; caller?: ConversationContext }
export interface SettingsStore {
  get(): Settings
  setRead(on: boolean): Settings
  setPrefix(on: boolean): Settings
  setWritable(group: string, on: boolean): Settings
  /** A new link starts with no group writable: group ids belong to the account that was linked. */
  forgetGroups(): Settings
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
  const view = (): Settings => ({
    read: current.read,
    prefix: current.prefix,
    writable: current.writable,
  })
  const save = (
    next: StoredSettings,
    notify = true,
    cancellation?: SubscriptionCancellation,
  ): Settings => {
    writeAtomicallySync(file, JSON.stringify(next) + '\n')
    current = next
    if (notify) for (const listener of listeners) listener(cancellation)
    return view()
  }
  return {
    get: view,
    setRead: (on) =>
      save(
        {
          ...current,
          read: on,
          subscriptions: current.subscriptions.filter((one) =>
            canReadChat({ ...current, read: on }, one.group),
          ),
        },
        true,
        on ? undefined : 'unreadable',
      ),
    setPrefix: (on) => save({ ...current, prefix: on }, false),
    setWritable(group, on) {
      if (!GROUP_ID.test(group)) throw new Error('group')
      const rest = current.writable.filter((one) => one !== group)
      if (on && rest.length >= MAX_GROUPS) throw new Error('group')
      return save(
        {
          ...current,
          writable: on ? [...rest, group] : rest,
          subscriptions: on
            ? current.subscriptions
            : current.subscriptions.filter((one) => one.group !== group),
        },
        true,
        on ? undefined : { group },
      )
    },
    forgetGroups: () => save({ ...current, writable: [], subscriptions: [] }, true, 'all'),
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
      save(
        {
          ...current,
          subscriptions: current.subscriptions.filter(
            (one) =>
              one.group !== group ||
              one.workspace !== caller.workspace ||
              one.conversation !== caller.conversation,
          ),
        },
        true,
        { group, caller },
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
