import { readFile } from 'node:fs/promises'
import { checkServer, serverModels, serverProgramFrom } from './check'
import { handedOnTheServer, serverFiles } from './files'
import { createRemoteRuntime } from '@brobot2/runtime/remote'
import type { WirePrepareRequest, WirePrepareAnswer } from '../prepare-agent'
import { serverBridge } from './session-link'
import type { ServerTarget } from '@brobot2/shared'

type Target = ServerTarget

/**
 * The server side as the connections ask for it. The program it installs is the one this build
 * carries; a build that carries none says so as the reason the server cannot be set up.
 */
export function serverLinkOver(
  programFile: string,
  /** The folder this Mac's plugin host keeps for a plugin, when there is one. */
  pluginHome?: (plugin: string) => string | undefined,
) {
  const program = () => readFile(programFile).then(serverProgramFrom)
  return {
    check: async (of: Target, signal?: AbortSignal) => {
      try {
        return await checkServer(of, await program(), { signal })
      } catch (error) {
        if (signal?.aborted) throw error
        return {
          state: 'cannot-connect' as const,
          reason: 'This build has no server program to install.',
        }
      }
    },
    prepare: async (of: Target, request: WirePrepareRequest) => {
      return serverBridge(of).ask<WirePrepareAnswer>('prepare', request)
    },
    runtime: (of: Target, onStarted?: (facts: unknown) => void) =>
      createRemoteRuntime(of.provider, serverBridge(of), {
        onStarted,
        // A tool call from the server meets its files where this Mac meets the server's.
        toolCalls: (cwd) => {
          const files = serverFiles({ host: of.host, connection: of.connection, cwd })
          return (name, args, run) =>
            files.aroundToolCall(name, args, run as Parameters<typeof files.aroundToolCall>[2])
        },
        // A plugin call from the server meets its files the same way.
        pluginCalls: (cwd) =>
          serverFiles({ host: of.host, connection: of.connection, cwd }, { pluginHome })
            .pluginCalls,
      }),
    /** What a conversation there does with the files attached to its turns. */
    files: (of: Target) =>
      // Copying a file there names no folder of the conversation's.
      handedOnTheServer(serverFiles({ host: of.host, connection: of.connection, cwd: '/' })),
    models: (of: Target, signal?: AbortSignal) => serverModels(of, { signal }),
  }
}
