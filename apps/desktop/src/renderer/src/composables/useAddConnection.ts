import { computed, ref, shallowRef } from 'vue'
import type { Provider } from '@brobot2/shared'
import type { ConnectionKindView } from '../../../shared/connection-views'
import type { useClientProviders } from '../client-provider/injection'
import { takesAKey, takesAKeyAlone } from '../lib/connection-kinds'
import { readableError } from '../lib/session-record'
import type { KeyConnection } from './useKeyConnections'

const couldntSave = (text: string) => ({ text, summary: "Couldn't save. Try again." })
const couldntSaveKey = (text: string) => ({ text, summary: "Couldn't save the key. Try again." })

/** The add sheet of a provider's connections, and what saving it does for the kind chosen. */
export function useAddConnection(
  client: ReturnType<typeof useClientProviders>,
  facts: {
    readonly provider: () => Provider
    /** The listed connections, whose names a new one's suggestion avoids. */
    readonly listed: () => readonly { readonly name: string }[]
    readonly builtInKey: () => string | null
    /** The kind a key is added as, once the kinds are read. */
    readonly keyKind: () => Promise<ConnectionKindView | undefined>
    /** Whether the built-in key has no key yet, so the next one added is its. */
    readonly builtInFree: () => boolean
    readonly apiKey: () => KeyConnection['apiKey']
    readonly keyOf: (connectionId: string) => KeyConnection['apiKey']
    /** A row's name as the list writes it. */
    readonly titleOf: (row: { readonly name: string }) => string
    /** Shows the connection just added, whose row the list's own first check starts from. */
    readonly added: (connectionId: string) => Promise<void>
    /** Whether the list is still on screen. */
    readonly open: () => boolean
  },
) {
  /** The name the add sheet offers, `null` while it is closed. */
  const addingAs = ref<string | null>(null)
  /** The kind the add sheet is of; the key's while it is not known. */
  const addingKind = shallowRef<ConnectionKindView | undefined>(undefined)
  const addBusy = ref(false)
  const addSaid = ref<{ text: string; summary?: string } | null>(null)
  /** Whether saving the open sheet checks a key. */
  const checksAKey = computed(() => addingKind.value === undefined || takesAKey(addingKind.value))
  const sheetFacts = computed(() => ({
    fields: addingKind.value?.fields,
    note: addingKind.value?.note,
    help: addingKind.value?.help,
    checkSpends:
      checksAKey.value && !addingKind.value?.checkCostUnsaid
        ? facts.apiKey().checkSpends.value
        : undefined,
  }))

  function openSheet(kind: ConnectionKindView | undefined): void {
    // A suggestion only: saving checks the name against every record.
    const taken = new Set(facts.listed().map((row) => row.name.toLowerCase()))
    const label = kind?.label ?? 'API key'
    let name = label
    for (let number = 2; taken.has(name.toLowerCase()); number++) name = `${label} ${number}`
    addSaid.value = null
    addingKind.value = kind
    addingAs.value = name
  }

  async function show(id: string): Promise<void> {
    addingAs.value = null
    await facts.added(id)
  }

  /** Adds a connection from its kind's fields; a server's first check also sets it up. */
  async function saveNewFields(
    kind: ConnectionKindView,
    name: string,
    values: Record<string, string>,
  ): Promise<void> {
    if (addBusy.value) return
    addBusy.value = true
    addSaid.value = null
    const provider = facts.provider()
    try {
      const { host } = values
      const added =
        host === undefined
          ? await client.addProviderConnection({ provider, kindId: kind.id, name, fields: values })
          : { connection: await client.addServerConnection({ provider, name, host }) }
      if ('refused' in added) {
        addSaid.value = couldntSave(added.refused)
        return
      }
      if (!facts.open()) return
      await show(added.connection.id)
      if (takesAKey(kind)) await facts.keyOf(added.connection.id).checkKey()
    } catch (error) {
      addSaid.value = couldntSave(readableError(error))
    } finally {
      addBusy.value = false
    }
  }

  /** Saves the key as the built-in connection while that has none, else as a new connection. */
  async function saveNewKey(
    chosen: ConnectionKindView | undefined,
    name: string,
    key: string,
  ): Promise<void> {
    if (addBusy.value) return
    addBusy.value = true
    addSaid.value = null
    const provider = facts.provider()
    try {
      // A row holds its name before it is set up, so the records say which names are taken.
      const records = (await client.providerConnections()).filter(
        (row) => row.provider === provider,
      )
      const builtIn = facts.builtInFree()
        ? records.find((row) => row.id === facts.builtInKey())
        : undefined
      // The built-in key is saved before it is renamed, so a taken name is refused before the key is.
      const wanted = name.toLowerCase()
      if (builtIn && records.some((row) => row !== builtIn && row.name.toLowerCase() === wanted)) {
        addSaid.value = { text: 'A connection with this name already exists.' }
        return
      }
      let id: string
      if (builtIn) {
        if (!(await facts.apiKey().saveAndCheck(key))) {
          addSaid.value = facts.apiKey().keySaid.value
          return
        }
        if (name !== facts.titleOf(builtIn))
          await client.updateProviderConnection({
            provider,
            connectionId: builtIn.id,
            name,
            description: builtIn.description ?? null,
          })
        id = builtIn.id
      } else {
        // The sheet can be opened before the kinds are read.
        const kind = chosen ?? (await facts.keyKind())
        const field = kind?.fields[0]
        if (kind === undefined || field === undefined) {
          addSaid.value = couldntSaveKey('The key wasn’t saved.')
          return
        }
        const added = await client.addProviderConnection({
          provider,
          kindId: kind.id,
          name,
          fields: { [field.name]: key },
        })
        if ('refused' in added) {
          addSaid.value = couldntSaveKey(`The key wasn’t saved. ${added.refused}`)
          return
        }
        id = added.connection.id
      }
      if (!facts.open()) return
      await show(id)
      // The built-in key was checked as it was saved.
      if (!builtIn) await facts.keyOf(id).checkKey()
    } catch (error) {
      addSaid.value = couldntSaveKey(readableError(error))
    } finally {
      addBusy.value = false
    }
  }

  function saveNew({ name, values }: { name: string; values: Record<string, string> }): void {
    const kind = addingKind.value
    // A key alone fills the built-in connection or adds another; more is the kind's own fields.
    if (kind === undefined || takesAKeyAlone(kind))
      void saveNewKey(kind, name, values[kind?.fields[0]?.name ?? 'key'] ?? '')
    else void saveNewFields(kind, name, values)
  }

  return { addingAs, addingKind, addBusy, addSaid, sheetFacts, openSheet, saveNew }
}
