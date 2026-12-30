import { readFile } from 'node:fs/promises'
import { checkAgentHost, agentHostModels, agentHostFrom } from './check'
import { handedOnTheServer, serverFiles, type FolderLocations } from './files'
import { lookAtServer, removeAgentHost } from './install'
import type { TakingIn } from './older-program'
import { aServerLostBy, createRemoteRuntime } from '@brobot2/runtime/remote'
import type { WirePrepareRequest, WirePrepareAnswer } from '../prepare-agent'
import { agentHostBridge } from './session-link'
import { serverNotReached } from './ssh'
import type { ServerTarget } from '@brobot2/shared'

type Target = ServerTarget

/**
 * The server side as the connections ask for it. The agent host it installs is the one this build
 * carries; a build that carries none says so as the reason the server cannot be set up.
 */
export function agentHostLinkOver(
  agentHostFile: string,
  /** The folder this Mac's plugin host keeps for a plugin, when there is one. */
  pluginHome?: (plugin: string) => string | undefined,
  /** Takes in the answers a connection's agent host still keeps, before it is replaced. */
  takeInAnswers?: (connection: string) => TakingIn,
  folderLocations?: FolderLocations,
) {
  const program = () => readFile(agentHostFile).then(agentHostFrom)
  return {
    check: async (of: Target, signal?: AbortSignal) => {
      try {
        return await checkAgentHost(of, await program(), {
          signal,
          beforeReplacing: takeInAnswers && (() => takeInAnswers(of.connection)),
        })
      } catch (error) {
        if (signal?.aborted) throw error
        return {
          state: 'cannot-connect' as const,
          reason: 'This build has no agent host to install.',
        }
      }
    },
    prepare: async (of: Target, request: WirePrepareRequest, signal?: AbortSignal) => {
      const bridge = agentHostBridge(of)
      try {
        return await bridge.ask<WirePrepareAnswer>('prepare', request, signal)
      } catch (error) {
        throw aServerLostBy(bridge, error) ?? error
      }
    },
    runtime: (of: Target, onStarted?: (facts: unknown) => void) =>
      createRemoteRuntime(of.provider, agentHostBridge(of), {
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
      handedOnTheServer(
        serverFiles({ host: of.host, connection: of.connection, cwd: '/' }, { folderLocations }),
      ),
    models: (of: Target, signal?: AbortSignal) => agentHostModels(of, { signal }),
    notReached: (host: string) => serverNotReached(host),
    look: (of: Target) => lookAtServer(of.host, of.connection, {}),
    remove: (of: Target) => removeAgentHost(of.host, of.connection, {}),
  }
}
