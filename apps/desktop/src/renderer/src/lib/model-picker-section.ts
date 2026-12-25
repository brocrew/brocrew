import { onAServer, type ProviderConnection } from '@brobot2/shared'
import type { Provider, ProviderProgram } from '../../../shared/runtime-ipc'
import type { ModelList, ReportedModel } from '../../../shared/model-choice-contracts'
import type { OfferedConnection } from '../../../shared/provider-launch'
import { sameModel, theEffortToPick, theListedRow } from '../../../shared/model-choice'
import {
  type ConnectionKinds,
  SETTING_UP_SERVER,
  statusSaid,
  unreachedSaid,
} from './connection-kinds'
import { modelField } from './model-field'
import {
  inTheListsSpelling,
  isNoLongerListed,
  NO_LONGER_LISTED,
  thePickerRows,
  theEffortsOffered,
  type ModelLists,
  type PickedModel,
} from './model-lists'

export const CHOOSE_CONNECTION = 'Choose a connection.'

export interface ModelPickerProps {
  providers: readonly Provider[]
  /** Fresh-conversation and default editors may choose a connection; model-only hosts do not. */
  chooseConnection?: boolean
  requireLaunchPair?: boolean
  recordedConnection?: boolean
  connectionName?: string
  /** Stored read route, including conversations with no selected model. */
  connectionId?: string
  connectionProvider?: Provider
  /** Only the tab to open, never a choice of connection or model. */
  firstProvider?: Provider
  readiness?: Readonly<Partial<Record<Provider, boolean | null>>> | null
  programs?: Readonly<Partial<Record<Provider, ProviderProgram>>> | null
  setUp?: (provider: Provider) => void
  profileId?: string
  shown: PickedModel | null
  drafted?: PickedModel | null
  empty?: string
  reported?: ReportedModel | null
  takeWords: string
  /** Commits the draft: answers the door's refusal, verbatim, or `null`. */
  take: (pick: PickedModel) => Promise<string | null>
  reaches?: ((pick: PickedModel, list: ModelList | null) => string | null) | undefined
  note?: string | null
  fixed?: boolean
  readOnly?: boolean
  /** Faceless hosts supply opener buttons that name this panel and receive focus back. */
  faceless?: boolean
  lists?: ModelLists
  /** Connections to offer while the server used last hasn't answered; each is checked once chosen. */
  recordedMeanwhile?: readonly ProviderConnection[]
  /** The server used last while it is asked for the first time. */
  checkingConnection?: string
}

export const modelPickerDefaults = {
  profileId: undefined,
  chooseConnection: false,
  requireLaunchPair: false,
  recordedConnection: false,
  connectionName: undefined,
  connectionId: undefined,
  connectionProvider: undefined,
  firstProvider: undefined,
  readiness: null,
  programs: null,
  setUp: undefined,
  empty: 'Nothing chosen',
  reported: null,
  drafted: null,
  reaches: undefined,
  note: null,
  fixed: false,
  readOnly: false,
  faceless: false,
  lists: undefined,
  recordedMeanwhile: () => [],
  checkingConnection: undefined,
}

export function modelPickerSection(
  lists: Pick<ModelLists, 'held' | 'choices'>,
  provider: Provider,
  profileId: string | undefined,
  ready: boolean | null,
  startsOn: PickedModel | null,
  suppliedName: string | undefined,
  selectedConnectionId?: string,
  readConnectionId?: string,
  recordedConnectionId?: string,
  /** Where a connection stands, in its kind's words. */
  said: (connection: OfferedConnection) => string = (row) => statusSaid(undefined, row.auth),
  recordedMeanwhile: readonly ProviderConnection[] = [],
  /** Supplied only when the picker offers a choice of connections. */
  choosing?: Pick<ConnectionKinds, 'signsIn'>,
) {
  const held = lists.held(provider, profileId, readConnectionId)
  const list = held?.state === 'answered' ? held.list : null
  const name = suppliedName ?? 'This provider'
  const providerHeld = readConnectionId === undefined ? held : lists.held(provider, profileId)
  const suppliedConnections =
    (held?.state === 'answered' ? held.connections : undefined) ??
    (providerHeld?.state === 'answered' ? providerHeld.connections : undefined) ??
    []
  /** While the server used last is asked, every recorded row keeps its place, read or not. */
  const inRecordedOrder = (read: readonly OfferedConnection[]): readonly OfferedConnection[] => {
    const rows = recordedMeanwhile.filter((row) => row.provider === provider)
    return [
      ...read.filter((one) => !rows.some((row) => row.id === one.id)),
      ...rows.map((row) => read.find((one) => one.id === row.id) ?? { ...row, kind: '' }),
    ]
  }
  const recorded =
    recordedConnectionId === undefined
      ? undefined
      : lists.held(provider, profileId, recordedConnectionId)
  const own =
    recorded?.state === 'answered'
      ? recorded.connections?.find((row) => row.id === recordedConnectionId)
      : undefined
  const allConnections =
    own !== undefined && !suppliedConnections.some((row) => row.id === own.id)
      ? [...suppliedConnections, own]
      : suppliedConnections
  const recordedChoices =
    recordedConnectionId === undefined
      ? null
      : lists.choices(provider, profileId, recordedConnectionId)
  const connections =
    recordedConnectionId === undefined
      ? inRecordedOrder(allConnections)
      : recordedChoices === null
        ? []
        : (recordedChoices.conversationConnections ?? allConnections)
  const failure =
    held?.state === 'unread' || (held?.state === 'answered' && !held.refreshing)
      ? held.why
      : undefined
  let field = modelField({
    catalogue:
      failure !== undefined
        ? { ok: false, reason: 'refused', detail: failure }
        : list === null
          ? null
          : (list.notAsked ?? {
              ok: true,
              models: list.models.filter((row) => row.addedBy === 'the-provider'),
            }),
    ready,
    provider: name,
  })
  const current = startsOn?.provider === provider ? startsOn.model : null
  const chosen = connections.find((row) => row.id === selectedConnectionId)
  const ofItsServer = chosen === undefined ? null : unreachedSaid(chosen)
  const needsConnection =
    choosing !== undefined &&
    selectedConnectionId === undefined &&
    connections.some((row) => row.auth?.state === 'usable')
  if (needsConnection)
    field = { state: 'asking', choices: null, message: CHOOSE_CONNECTION, tone: 'note' }
  else if (
    recordedConnectionId === undefined &&
    chosen !== undefined &&
    !onAServer(chosen) &&
    choosing?.signsIn(provider, chosen.id) &&
    field.state === 'refused' &&
    ready !== true &&
    lists.choices(provider, profileId, readConnectionId)?.settingUpServer
  )
    field = { state: 'asking', choices: null, message: SETTING_UP_SERVER, tone: 'note' }
  return {
    provider,
    ready,
    connections,
    /** Whether the set-up connections have been read, so one that is missing is not set up. */
    listed: held?.state === 'answered' && held.connections !== undefined,
    selectable:
      (readConnectionId === undefined || held?.state === 'answered') &&
      (ready === true || chosen !== undefined),
    name,
    // A chosen connection says where it stands; without one, the provider's readiness is said.
    readyWords:
      chosen !== undefined
        ? ` · ${said(chosen)}`
        : ready === false
          ? ' · Not set up'
          : ready !== true
            ? ' · Checking…'
            : ' · Ready',
    list,
    // A set-up connection that is failing says where it stands, never that nothing is set up.
    field:
      ofItsServer !== null && field.retry === true
        ? { ...field, message: ofItsServer, retryWords: 'Check again' }
        : field.notSetUp === true && chosen !== undefined
          ? {
              ...field,
              message: `${said(chosen)}. Check it in Settings → Providers.`,
              retry: true,
            }
          : field,
    rows: thePickerRows(list, current).map((one) => ({
      ...one,
      mark: one.row === null && isNoLongerListed(list, one.id) ? NO_LONGER_LISTED : null,
    })),
  }
}

export function modelPickerWords(providerName: (provider: Provider) => string | undefined) {
  function face(
    world: {
      readonly shown: PickedModel | null
      readonly chooseConnection?: boolean
      readonly recordedConnection?: boolean
      readonly connectionName?: string
      readonly connectionId?: string
      readonly providers: readonly Provider[]
      readonly reported: ReportedModel | null
      readonly empty: string
    },
    listOf: (provider: Provider) => ModelList | null,
    lists?: ModelLists,
    profileId?: string,
    metadata: readonly ProviderConnection[] = [],
  ): string {
    const shown = world.shown
    if (shown === null) return world.empty
    const name = providerName(shown.provider)
    const legacy = lists?.choices(shown.provider, profileId)
    const id =
      world.connectionId ??
      shown.connectionId ??
      (world.chooseConnection && !world.recordedConnection
        ? legacy?.defaultConnectionId
        : undefined)
    const choices = lists?.choices(shown.provider, profileId, id) ?? legacy
    const connection = choices?.connections?.find((row) => row.id === id)
    const connectionName =
      metadata.find((row) => row.id === id && row.provider === shown.provider)?.name ??
      world.connectionName ??
      connection?.name
    const who =
      connectionName !== undefined
        ? `${name ?? 'Provider'} · ${connectionName} · `
        : world.providers.length > 1 && name !== undefined
          ? `${name} · `
          : ''
    const selected = inTheListsSpelling(listOf(shown.provider), shown.model)
    const row = theListedRow(listOf(shown.provider)?.models ?? [], selected)
    const model =
      world.recordedConnection && row?.resolvesTo ? `${selected} → ${row.resolvesTo}` : selected
    const pair = shown.effort === null ? model : `${model} · ${shown.effort}`
    const said = reported(world.reported, shown, world.providers)
    return `${who}${pair}${said === null ? '' : ' (selected)'}`
  }

  function effort(
    draft: { readonly provider: Provider; readonly model: string } | null,
    offered: ReturnType<typeof theEffortsOffered> | null,
    effort: string | null | undefined,
  ) {
    const model = draft?.model ?? null
    const levels = offered?.known === true ? offered.levels : []
    const description = levels.find((level) => level.id === effort)?.description ?? null
    const silence =
      draft === null || offered === null
        ? null
        : !offered.known
          ? `${providerName(draft.provider) ?? 'This provider'} could not be asked which efforts “${model}” offers.`
          : null
    const wanted =
      model !== null && effort === undefined
        ? theEffortToPick(
            model,
            levels.map((level) => level.id),
          )
        : null
    return { description, silence, wanted }
  }

  /** The provider's reported model beside the selected model, only where they differ. */
  function reported(
    reported: ReportedModel | null,
    shown: PickedModel | null,
    providers: readonly Provider[],
  ): string | null {
    if (reported == null) return null
    const effortDiffers = reported.effort !== undefined && reported.effort !== shown?.effort
    if (shown !== null && sameModel(reported.model, shown.model) && !effortDiffers) return null
    const provider = shown?.provider ?? providers[0]
    if (provider === undefined) return null
    return `· ${providerName(provider) ?? 'This provider'} reports ${reported.model}${reported.effort === undefined ? '' : ` at ${reported.effort}`}`
  }

  function connection(
    provider: Provider | undefined,
    id: string | undefined,
    rows: readonly ProviderConnection[],
    name?: string,
  ) {
    const row = rows.find((row) => row.provider === provider && row.id === id)
    return `${provider === undefined ? 'Provider' : (providerName(provider) ?? provider)} · ${name ?? row?.name ?? id ?? 'Connection not recorded'}`
  }

  function unlistedConnection(
    world: Pick<ModelPickerProps, 'recordedConnection' | 'providers' | 'connectionName'>,
    sections: readonly Pick<ReturnType<typeof modelPickerSection>, 'connections' | 'listed'>[],
    selected?: string,
  ): string | null {
    if (
      !world.recordedConnection ||
      sections.some((section) => section.connections.some((row) => row.id === selected))
    )
      return null
    const named = connection(world.providers[0], selected, [], world.connectionName)
    return selected !== undefined && sections.some((section) => section.listed)
      ? `${named} · Not set up`
      : named
  }
  return { face, effort, reported, connection, unlistedConnection }
}

/** The existing picker face and provider report, used by the conversation's custom opener. */
export function conversationModelFace(
  picker: {
    readonly faceWords: string
    readonly reportedSays: string | null
    readonly panelId: string
    readonly isOpen: boolean
  } | null,
  connectionId: string | undefined,
  model: string | null | undefined,
  canChange: boolean,
  canOpen: boolean,
) {
  const text = picker && (connectionId || model === 'default') ? picker.faceWords : model
  const title = [text ? `Model: ${text}` : 'No model named yet', picker?.reportedSays]
    .filter(Boolean)
    .join(' ')
  const attributes = canOpen
    ? {
        type: 'button' as const,
        popovertarget: picker?.panelId,
        'aria-haspopup': 'dialog' as const,
        'aria-expanded': picker?.isOpen ?? false,
        'aria-label': text
          ? `${canChange ? 'Change' : 'View'} model, now ${text}`
          : canChange
            ? 'Choose a model'
            : 'View models',
      }
    : {}
  return { text, title, attributes }
}
