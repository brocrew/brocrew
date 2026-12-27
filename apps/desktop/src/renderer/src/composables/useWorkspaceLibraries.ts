import type { ClientScreenApi } from '../../../shared/client-screen-api'
import type { ClientSessionApi } from '../../../shared/client-session-api'
import { createFilesLibrary, provideFilesLibrary } from './useFilesLibrary'
import { createPersonDocuments, providePersonDocuments } from './usePersonDocuments'
import { createTeamProfileGraph, provideTeamProfileGraph } from './useTeamProfileGraph'

export function useWorkspaceLibraries({
  runtime,
  sessions,
  workspace,
  selected,
  conversationName,
  agentIn,
  listed,
}: {
  runtime: () => Pick<ClientScreenApi, 'filesLibrary' | 'teamProfileGraph'>
  sessions: Pick<ClientSessionApi, 'documents' | 'documentNow'>
  workspace: () => string | null
  selected: () => string | null
  conversationName: (id: string) => string
  agentIn: (id: string) => string | null
  listed: Parameters<typeof createPersonDocuments>[0]['listed']
}) {
  const filesLibrary = createFilesLibrary({
    read: (request) => runtime().filesLibrary(request),
    workspace,
    selected,
    conversationName,
  })
  provideFilesLibrary(filesLibrary)
  const personDocuments = createPersonDocuments({
    api: sessions,
    workspace,
    conversationName,
    agentIn,
    listed,
  })
  providePersonDocuments(personDocuments)
  const teamProfileGraph = createTeamProfileGraph({
    read: (request) => runtime().teamProfileGraph(request),
    workspace,
  })
  provideTeamProfileGraph(teamProfileGraph)
  return { filesLibrary, personDocuments, teamProfileGraph }
}
