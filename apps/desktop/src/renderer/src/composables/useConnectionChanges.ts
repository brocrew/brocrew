import type { Provider } from '@brobot2/shared'
import type { CHANGES, WindowDid } from '../../../shared/asked-of-window'
import type { ConnectionKindView, ConnectionView } from '../../../shared/connection-views'
import { providerCatalogue } from '../client-provider/catalogue'
import { useClientProviders } from '../client-provider/injection'
import { freeName, runsOnAServer, serverSays, takesAKey } from '../lib/connection-kinds'
import { opensKeyForm } from '../lib/key-form'
import { did, not } from '../lib/window-did'
import { useConnectionKinds } from './useConnectionKinds'
import { firstCheckOf, serverRemoved } from './useServerConnections'
import { useVisibleProviders } from './useVisibleProviders'

interface AskedOfConnections {
  readonly target: string
  readonly name: string
  readonly provider: Provider | ''
}
type ConnectionChange = Extract<
  (typeof CHANGES)[number],
  `${string}-server` | `${string}-connection`
>

interface Known {
  readonly id: Provider
  readonly name: string
}
interface Listed {
  readonly row: ConnectionView
  readonly kind: ConnectionKindView | undefined
  readonly of: Known
}

/** What the Providers page does with servers and connections. No key passes through here. */
export function useConnectionChanges(
  openProviders: () => Promise<WindowDid>,
): Record<ConnectionChange, (asked: AskedOfConnections) => Promise<WindowDid>> {
  const client = useClientProviders()
  const kinds = useConnectionKinds(client)
  const catalogue = providerCatalogue(client)
  const visible = useVisibleProviders(() =>
    catalogue.held.value.state === 'answered' ? catalogue.held.value.providers : [],
  )

  /** The one said, or where none is, all that Providers shows. */
  async function providersMeant(said: Provider | ''): Promise<readonly Known[] | WindowDid> {
    await catalogue.read()
    const found = visible.value
      .map(({ id, displayName }) => ({ id: id as Provider, name: displayName }))
      .filter(({ id }) => said === '' || id === said)
    return found.length > 0 ? found : not('The providers could not be read. Try again in a moment.')
  }

  /** The one provider meant, with its kind of connection that fits. */
  async function providerWith(
    id: Provider | '',
    fits: (kind: ConnectionKindView) => boolean,
    lacks: string,
  ): Promise<WindowDid | { of: Known; kind: ConnectionKindView }> {
    const found = await providersMeant(id)
    if ('done' in found) return found
    const [of] = found
    if (of === undefined || found.length > 1)
      return not(`Say which provider: ${found.map(({ name }) => name).join(', ')}.`)
    await kinds.read(of.id)
    const kind = kinds.of(of.id)?.find(fits)
    return kind === undefined ? not(`${of.name} ${lacks}`) : { of, kind }
  }

  /** The one connection called this, or why there is none. */
  async function connectionCalled(
    { target, provider }: AskedOfConnections,
    named: string,
    fits: (one: Listed) => boolean,
  ): Promise<WindowDid | Listed> {
    const from = await providersMeant(provider)
    if ('done' in from) return from
    const listed = (
      await Promise.all(
        from.map(async (of): Promise<Listed[]> => {
          const [rows] = await Promise.all([client.connectionViews(of.id), kinds.read(of.id)])
          const kindOf = (row: ConnectionView) => kinds.of(of.id)?.find(({ id }) => id === row.kind)
          return rows.map((row) => ({ row, kind: kindOf(row), of }))
        }),
      )
    ).flat()
    const word = target.toLowerCase()
    const called = listed.filter(
      ({ row }) => row.name.toLowerCase() === word || row.host === target,
    )
    const found = called.filter(fits)
    const [one] = found
    const says = ({ row, of }: Listed) =>
      `${row.name} (${of.name}${row.host === undefined ? '' : `, ${row.host}`})`
    if (found.length > 1)
      return not(
        `Several are called ${target}: ${found.map(says).join(', ')}. Say its provider, or a server’s address.`,
      )
    if (one !== undefined) return one
    if (called.length > 0)
      return not(
        `${called.map(says).join(', ')} is not a ${named}. The person changes it in Providers.`,
      )
    const there = listed.filter(fits).map(says).join(', ')
    return not(
      `There is no ${named} called ${target}. ${there === '' ? 'There are none.' : `There are: ${there}.`}`,
    )
  }

  async function addServer({ target: host, name, provider }: AskedOfConnections) {
    const found = await providerWith(provider, runsOnAServer, 'does not run on a server.')
    if ('done' in found) return found
    const { of, kind } = found
    const added = await client.addServerConnection({
      provider: of.id,
      name: name || freeName(kind.label, await client.connectionViews(of.id)),
      host,
    })
    const said = await firstCheckOf(client, of.id, added.id)
    if (said?.state === 'usable') return did(`${added.name} is added to ${of.name} and ready.`)
    const why = said?.state === 'unknown' || said?.state === 'absent' ? said : undefined
    return did(
      [
        `${added.name} is added to ${of.name}, but it is not ready yet.`,
        ...(said ? [serverSays(said, added.name)] : []),
        ...(why?.state === 'unknown' ? [why.reason] : []),
        ...(why?.command
          ? [`For the person to run in a terminal, as Providers shows too: ${why.command}`]
          : []),
      ]
        .filter((part, at, all) => part && all.indexOf(part) === at)
        .join('\n'),
    )
  }

  async function rename(asked: AskedOfConnections) {
    const found = await connectionCalled(
      asked,
      'connection that can be renamed',
      ({ kind }) => kind?.actions.includes('rename') === true,
    )
    if ('done' in found) return found
    const { row, of } = found
    const changed = await client.updateProviderConnection({
      provider: of.id,
      connectionId: row.id,
      name: asked.name,
      description: row.description ?? null,
    })
    return 'notMoved' in changed
      ? not(`${row.name} was not renamed.`)
      : did(`${row.name} (${of.name}) is now called ${changed.name}.`)
  }

  async function removeServer(asked: AskedOfConnections) {
    const found = await connectionCalled(asked, 'server', ({ row }) => row.host !== undefined)
    if ('done' in found) return found
    const { row, of } = found
    await client.removeProviderConnection({ provider: of.id, connectionId: row.id })
    serverRemoved(row.id)
    return did(
      `${row.name} is removed from ${of.name}. Its conversations stop until a server is added there again with the same address: ${row.host!}.`,
    )
  }

  async function addKeyConnection({ provider }: AskedOfConnections) {
    const found = await providerWith(provider, takesAKey, 'takes no key.')
    if ('done' in found) return found
    const { of } = found
    const program = (await client.providerVersions())[of.id].program
    if (program?.standing === 'missing')
      return not(`${of.name} is not installed on this computer. Install it in Providers first.`)
    const page = await openProviders()
    if (!page.done) return page
    return (await opensKeyForm(of.id))
      ? did(`The form for a ${of.name} key is open. The person types the key there and saves it.`)
      : not('Providers is open, but the form did not open.')
  }

  return {
    'add-server': addServer,
    'rename-connection': rename,
    'remove-server': removeServer,
    'add-key-connection': addKeyConnection,
  }
}
