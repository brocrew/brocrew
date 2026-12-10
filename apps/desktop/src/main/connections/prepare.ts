import type { AgentRuntime } from '@brobot2/runtime'
import type { PreparedConnection } from '@brobot2/runtime/provider-module'
import type { ProviderConnection } from '@brobot2/shared'
import type { ConnectionKind } from './kind'
import { kindIdOf } from './kinds'

/** Prepare one recorded kind, its shared profile folder, and the runtime that consumes its start. */
export function connectionLaunch<Start>({
  homeOf,
  folder,
  secret,
  kinds,
  afterPrepare,
  runtimeFor,
}: {
  readonly homeOf: (profileId: string) => string
  readonly folder: (profileId: string) => Promise<string>
  readonly secret: (connectionId: string) => string | null | Promise<string | null>
  readonly kinds: readonly ConnectionKind<Start>[]
  readonly afterPrepare?: (start: Start) => Promise<Start>
  readonly runtimeFor: (prepared: PreparedConnection<Start>) => AgentRuntime
}) {
  return async (profileId: string, connection: ProviderConnection, revision = 0) => {
    const kind = kinds.find((one) => one.id === kindIdOf(connection))!
    let preparing: Promise<string> | undefined
    const prepareFolder = () => (preparing ??= folder(profileId))
    let start = await kind.prepare({
      record: connection,
      get folder() {
        return homeOf(profileId)
      },
      prepareFolder,
      secret: () => secret(connection.id),
    })
    const home = await prepareFolder()
    if (afterPrepare) start = await afterPrepare(start)
    return {
      home,
      runtime: runtimeFor({ connectionId: connection.id, revision, folder: home, start }),
    }
  }
}
