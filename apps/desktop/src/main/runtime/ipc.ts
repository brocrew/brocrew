import { executeForestCommand } from './forest-command'
import { MOVE_WORDS } from '../../shared/move-request'
import { namesADocument } from '../../shared/person-documents'
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import {
  RUNTIME_COMMAND_CHANNEL,
  RUNTIME_EVENT_CHANNEL,
  RUNTIME_LIVENESS_CHANNEL,
  type RuntimeCommandKind,
  type RuntimeCommandResult,
} from '../../shared/runtime-ipc'
import { DISCONNECTED_BLOCK } from '../../shared/runtime-ipc-parts/session-state'
import { startFailureOf } from '@brobot2/runtime'
import { RemoteSessionDisconnected } from '@brobot2/runtime/remote'
import type { RuntimeEventSink, RuntimeHost } from './runtime-host'
import { askedTwice } from '../asked-twice'
import type { MainThreadWork } from '../stall-watch'
import { DEFAULT_PROFILE_ID } from '../profiles'
import { whyALaunchWasRefused } from './launch-refusal'
import { sinkOwnerId } from './window-caller'
import { isAPageReport, type PageReceipt } from './page-performance'
import { describeIssues } from './ipc-input'
import { runtimeCommandSchema } from './ipc-schemas'
import { libraryQueryFromCommand } from './ipc-conversation-commands'
import { executeConnectionCommand } from './ipc-connection-commands'
import { executeAgentGivenCommand } from './ipc-agent-given-commands'
import { ANSWERED_DURING_A_QUIT, refusedDuringAQuit } from './ipc-doors'
import { askingAs } from '../window-read-askers'
import { aListingPostedAsk, WindowListingPostings } from './window-listing-postings'
import type { ListingAnswer } from '../../shared/listing-published'

export { runtimeCommandSchema } from './ipc-schemas'
export { refusedDuringAQuit } from './ipc-doors'

/** Electron imports stay type-only so plain Node tests can load this module. */

type Answer<K extends RuntimeCommandKind> =
  RuntimeCommandResult<K> | Promise<RuntimeCommandResult<K>>

/** Which assistant passed the words on is known now; another may be chosen before their answer. */
const passedOn = (host: RuntimeHost, { viaAssistant }: { viaAssistant?: true | undefined }) => {
  if (!viaAssistant) return {}
  const passedOnBy = host.assistantConversation()
  return { viaAssistant, ...(passedOnBy !== null && { passedOnBy }) }
}

/**
 * Validate one command and run it. Setting breadcrumbs follow the call, since the new
 * value holds only once it is accepted.
 */
export async function executeRuntimeCommand(
  host: RuntimeHost,
  sink: RuntimeEventSink,
  raw: unknown,
): Promise<unknown> {
  const parsed = runtimeCommandSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(`invalid runtime command: ${describeIssues(parsed.error)}`)
  }
  const command = parsed.data
  if (host.closing && !ANSWERED_DURING_A_QUIT.has(command.kind)) {
    // These answer a stamped refusal instead of throwing, so a window can order it.
    if (command.kind === 'personsQueue')
      return host.personsQueueRefused(refusedDuringAQuit(command.kind))
    if (command.kind === 'listConversations')
      return host.listingRefused(refusedDuringAQuit(command.kind))
    throw new Error(refusedDuringAQuit(command.kind))
  }
  if ('onScreen' in command && command.onScreen !== undefined)
    host.assistantSees(command.sessionId, command.onScreen)
  switch (command.kind) {
    case 'createSession':
      try {
        const created = await host.createSession(
          {
            provider: command.provider,
            ...(command.connectionId === undefined ? {} : { connectionId: command.connectionId }),
            cwd: command.cwd,
            approvalMode: command.approvalMode,
            profileId: command.profileId,
            reasoningEffort: command.reasoningEffort,
            model: command.model,
            planMode: command.planMode,
            ultracode: command.ultracode,
            // Fields are copied by hand: one the schema accepts but this list omits is silently
            // dropped.
            launchKey: command.launchKey,
          },
          sink,
        )
        void host.afterALaunch(sink, { kind: 'conversation', asked: command, started: created })
        return created satisfies Answer<'createSession'>
      } catch (error) {
        const reason = command.answerARefusal === true ? whyALaunchWasRefused(error) : null
        if (reason === null) throw error
        // Electron logs a rejected handler's error but not an answered one, so log it here.
        console.warn(`runtime command createSession was refused (${reason}) and answered:`, error)
        const detail = startFailureOf(error)?.printed
        return {
          refused: {
            reason,
            said: error instanceof Error ? error.message : String(error),
            ...(detail === undefined ? {} : { detail }),
          },
        } satisfies Answer<'createSession'>
      }
    case 'send':
      return (await host.send(
        command.sessionId,
        command.text,
        sink,
        command.attachments,
        passedOn(host, command),
      )) satisfies Answer<'send'>
    case 'sendInterrupting':
      // sendInterrupting notes the breadcrumb itself, once the words are held.
      return (await host.sendInterrupting(
        command.sessionId,
        command.text,
        sink,
        command.attachments,
      )) satisfies Answer<'sendInterrupting'>
    case 'queueMessage':
      return (await host.queueMessage(
        command.sessionId,
        command.text,
        sink,
        command.attachments,
        'work',
        passedOn(host, command),
      )) satisfies Answer<'queueMessage'>
    case 'cancelQueuedMessage':
      return (await host.cancelQueuedMessage(
        command.sessionId,
        command.messageId,
        sink,
      )) satisfies Answer<'cancelQueuedMessage'>
    case 'takeBackAndStop':
      return (await host.takeBackAndStop(
        command.sessionId,
        command.messageId,
        sink,
      )) satisfies Answer<'takeBackAndStop'>
    case 'respondPermission':
      return (await host.respondPermission(
        command.sessionId,
        command.requestId,
        command.decision,
        sink,
        command.cardOrdinal,
      )) satisfies Answer<'respondPermission'>
    case 'resolveLink':
      return (await host.resolveLink(command.target)) satisfies Answer<'resolveLink'>
    case 'decideMoveRequest':
      if (!sink.aPersonIsBehindIt) throw new Error(MOVE_WORDS.personOnly)
      return (await host.decideMoveRequest(command, sink)) satisfies Answer<'decideMoveRequest'>
    case 'respondUserInput':
      return (await host.respondUserInput(
        command.sessionId,
        command.requestId,
        command.response,
        sink,
        command.cardOrdinal,
      )) satisfies Answer<'respondUserInput'>
    case 'answerAction':
      return (await host.answerAction(
        command.sessionId,
        command.request,
        command.done,
        command.note ?? null,
        sink,
      )) satisfies Answer<'answerAction'>
    case 'interrupt':
      // Before the call, so the breadcrumb lands on the turn the interrupt ends.
      host.noteUserCommand(command.sessionId, 'interrupted', sink)
      return (await host.interrupt(command.sessionId, sink)) satisfies Answer<'interrupt'>
    case 'pause':
      return (await host.pause(command.act, sink)) satisfies Answer<'pause'>
    case 'assistantConversation':
      return host.assistantConversation() satisfies Answer<'assistantConversation'>
    case 'chooseAssistant':
      return host.chooseAssistant(command.sessionId) satisfies Answer<'chooseAssistant'>
    case 'stopBackgroundWork':
      // No breadcrumb: the conversation is unchanged, and the stop arrives as its own event.
      return (await host.stopBackgroundWork(
        command.sessionId,
        command.id,
        sink,
      )) satisfies Answer<'stopBackgroundWork'>
    case 'close':
      // Before the call: close tears down the session the breadcrumb is written to.
      host.noteUserCommand(command.sessionId, 'closed', sink)
      return (await host.close(command.sessionId, sink)) satisfies Answer<'close'>
    case 'compact':
      return (await host.compactForAPerson(command.sessionId)) satisfies Answer<'compact'>
    case 'refreshConfig':
      return host.refreshConfig(command.sessionId, sink) satisfies Answer<'refreshConfig'>
    case 'setApprovalMode': {
      const result = await host.setApprovalMode(command.sessionId, command.mode, sink)
      host.noteUserCommand(command.sessionId, 'changed_approval_mode', sink, command.mode)
      return result satisfies Answer<'setApprovalMode'>
    }
    case 'setSessionSetting':
      return (await host.setSessionSetting(
        command.sessionId,
        command.body.kind === 'model'
          ? {
              kind: 'model',
              model: command.body.value,
              effort: command.body.effort,
              connectionId: command.body.connectionId,
            }
          : command.body.kind === 'reasoningEffort'
            ? { kind: 'reasoningEffort', effort: command.body.value }
            : { kind: 'planMode', on: command.body.on },
        sink,
      )) satisfies Answer<'setSessionSetting'>
    case 'endPlanMode':
      // Before the call: endPlanMode commits the mode change and can then fail its send.
      host.noteUserCommand(
        command.sessionId,
        command.text === undefined ? 'left_plan_mode' : 'started_the_plan',
        sink,
      )
      return (await host.endPlanMode(
        command.sessionId,
        sink,
        command.text,
      )) satisfies Answer<'endPlanMode'>
    case 'listResumable':
      return host.readForWindow(
        () => host.resumableSessions(),
        'listing',
      ) satisfies Answer<'listResumable'>
    case 'listUnresumable':
      return host.readForWindow(
        () => host.unresumableSessions(),
        'listing',
      ) satisfies Answer<'listUnresumable'>
    case 'adoptSessions':
      return (await host.adoptSessions()) satisfies Answer<'adoptSessions'>
    case 'exportSession':
      return (await host.exportSession({
        sessionId: command.sessionId,
        exportKind: command.exportKind,
      })) satisfies Answer<'exportSession'>
    case 'importBundleFile':
      return (await host.importBundleFile(command.path)) satisfies Answer<'importBundleFile'>
    case 'resume':
      return (await host.reopenForAPerson(
        command.sessionId,
        sink,
        command.launchKey ?? null,
        'reopen',
        command.choice,
      )) satisfies Answer<'resume'>
    case 'look':
      if (command.checkStatus)
        return (await host.checkServerStatus(command.sessionId, sink)) satisfies Answer<'look'>
      return (await host.look(
        command.sessionId,
        sink,
        command.claim === true,
      )) satisfies Answer<'look'>
    case 'stopLooking':
      // Whose look ends comes from the channel, so a window cannot end another window's.
      return host.stopLooking(command.sessionId, sink.ownerId) satisfies Answer<'stopLooking'>
    case 'startAndSend':
      return (await host.startAndSend(
        command.sessionId,
        command.text,
        sink,
        command.attachments,
        command.launchKey ?? null,
        command.choice,
      )) satisfies Answer<'startAndSend'>
    case 'cancelLaunch':
      // The owner comes from the sink, so a window can cancel a launch only if it owns it.
      return (await host.cancelLaunch(
        command.launchKey,
        sink.ownerId,
      )) satisfies Answer<'cancelLaunch'>
    case 'attachOpen':
      return host.attachOpenSessions(sink) satisfies Answer<'attachOpen'>
    case 'decisionsForAPerson':
      return host.readForWindow(() =>
        host.decisionsForAPerson(),
      ) satisfies Answer<'decisionsForAPerson'>
    case 'readLimitsDisplay':
      return host.readLimitsDisplay() satisfies Answer<'readLimitsDisplay'>
    case 'currentEpoch':
      return host.currentEpoch() satisfies Answer<'currentEpoch'>
    case 'personsQueue':
      return host.personsQueue() satisfies Answer<'personsQueue'>
    case 'listConversations':
      return host.listConversations() satisfies Answer<'listConversations'>
    case 'listRecentConversations':
      return host.listRecentConversations() satisfies Answer<'listRecentConversations'>
    case 'recentActivity':
      return host.recentActivity({
        from: command.from,
        to: command.to,
      }) satisfies Answer<'recentActivity'>
    case 'digest':
      return host.digest(command.from, command.to) satisfies Answer<'digest'>
    case 'workGivenBy':
      return host.workGivenBy(command.sessionId) satisfies Answer<'workGivenBy'>
    case 'whoCalledWhom':
      return host.whoCalledWhom(command.sessionId) satisfies Answer<'whoCalledWhom'>
    case 'whatBecameOfHeldMessages':
      return host.whatBecameOfHeldMessages(
        command.messages,
      ) satisfies Answer<'whatBecameOfHeldMessages'>
    case 'readWorkspace':
      return host.readForWindow(() => {
        return host.readWorkspace()
      }) satisfies Answer<'readWorkspace'>
    case 'whatIsBeingDone':
      return host.whatIsBeingDone() satisfies Answer<'whatIsBeingDone'>
    case 'readScheduledWork':
      return host.readScheduledWork() satisfies Answer<'readScheduledWork'>
    case 'cancelScheduledWork':
      return host.cancelScheduledWork(
        command.id,
        command.reason,
      ) satisfies Answer<'cancelScheduledWork'>
    case 'dismissScheduledReminder':
      return host.dismissScheduledReminder(command) satisfies Answer<'dismissScheduledReminder'>
    case 'claimScheduledReminderToast':
      return host.claimScheduledReminderToast(
        command,
      ) satisfies Answer<'claimScheduledReminderToast'>
    case 'whatEachConversationIsWaitingOn':
      return host.readForWindow(() => {
        return host.whatEachConversationIsWaitingOn()
      }) satisfies Answer<'whatEachConversationIsWaitingOn'>
    case 'forestReading':
    case 'forestNodes':
      return executeForestCommand(host, command)
    case 'workUnder':
      return host.workUnder(command) satisfies Answer<'workUnder'>
    case 'processMemory':
      return host.processMemory() satisfies Answer<'processMemory'>
    case 'claim':
      return host.claimSession(command.sessionId, sink) satisfies Answer<'claim'>
    case 'release':
      return host.releaseSession(command.sessionId, sink) satisfies Answer<'release'>
    case 'listLibrary':
      return (await host.listLibrary(
        libraryQueryFromCommand(command),
      )) satisfies Answer<'listLibrary'>
    case 'listStarredConversations':
      return (await host.listStarredConversations()) satisfies Answer<'listStarredConversations'>
    case 'setStarredConversation':
      return (await host.setStarredConversation(command)) satisfies Answer<'setStarredConversation'>
    case 'importRecordedSession':
      return (await host.importRecordedSession(
        command.sessionId,
      )) satisfies Answer<'importRecordedSession'>
    case 'importUserHomeSession':
      return (await host.importUserHomeSession(
        command.provider,
        command.providerSessionId,
      )) satisfies Answer<'importUserHomeSession'>
    case 'rebuildLedger':
      return (await host.rebuildLedger(command.sessionId)) satisfies Answer<'rebuildLedger'>
    case 'readWorkflowOutput':
      return host.readWorkflowOutput(
        command.sessionId,
        command.taskId,
      ) satisfies Answer<'readWorkflowOutput'>
    case 'readInstructionSource':
      return host.readInstructionSource(
        command.sessionId,
        command.index,
      ) satisfies Answer<'readInstructionSource'>
    case 'revealPath':
      return host.revealPath(command.sessionId, command.target) satisfies Answer<'revealPath'>
    case 'readConfigFile':
      return host.readConfigFile(command.sessionId, command.name) satisfies Answer<'readConfigFile'>
    case 'readCommandOutput':
      return (await host.readCommandOutput(
        command.sessionId,
        command.toolCallId,
      )) satisfies Answer<'readCommandOutput'>
    case 'readToolAnswer':
      return (await host.readToolAnswer(
        command.sessionId,
        command.toolCallId,
      )) satisfies Answer<'readToolAnswer'>
    case 'readResource':
      return (
        namesADocument(command.resourceId)
          ? await askedTwice(() => host.personDocuments.read(command.resourceId))
          : host.readResourceForAPerson(command.resourceId)
      ) satisfies Answer<'readResource'>
    case 'drawResource':
      return (
        namesADocument(command.resourceId)
          ? await askedTwice(() => host.personDocuments.draw(command.resourceId))
          : host.drawResourceForAPerson(command.resourceId)
      ) satisfies Answer<'drawResource'>
    case 'revealResource':
      return (
        namesADocument(command.resourceId)
          ? await askedTwice(() => host.personDocuments.reveal(command.resourceId))
          : host.revealResource(command.resourceId)
      ) satisfies Answer<'revealResource'>
    case 'openDocument':
      return (await askedTwice(() =>
        host.openDocument(command.id),
      )) satisfies Answer<'openDocument'>
    case 'documents':
      return (await host.listDocuments()) satisfies Answer<'documents'>
    case 'documentNow':
      return (await host.documentNow(command.id)) satisfies Answer<'documentNow'>
    case 'resolveMessagePaths':
      return (await host.resolveMessagePaths(command)) satisfies Answer<'resolveMessagePaths'>
    case 'openMessagePath':
      return (await askedTwice(() =>
        host.openMessagePath(command),
      )) satisfies Answer<'openMessagePath'>
    case 'revealMessagePath':
      return (await askedTwice(() =>
        host.revealMessagePath(command),
      )) satisfies Answer<'revealMessagePath'>
    case 'filesKept':
      if (command.scope === 'tree' && command.withAdded === true)
        return (await host.filesKeptForWindow(
          command.conversation,
          command.since,
        )) satisfies Answer<'filesKept'>
      return host.filesKept(command) satisfies Answer<'filesKept'>
    case 'filesLibrary':
      return (await host.filesLibraryForWindow(
        command.request,
        sink,
      )) satisfies Answer<'filesLibrary'>
    case 'teamProfileGraph':
      return (await host.teamProfileGraphForWindow(
        command.request,
        sink,
      )) satisfies Answer<'teamProfileGraph'>
    case 'searchWork':
      return (await host.searchWork(
        command.conversation,
        command.query,
      )) satisfies Answer<'searchWork'>
    case 'readChildState':
      return (await host.readChildState(
        command.sessionId,
        command.agentId,
        sink,
      )) satisfies Answer<'readChildState'>
    case 'sendToChild':
      return (await host.sendToChild(
        command.sessionId,
        command.agentId,
        command.text,
        sink,
      )) satisfies Answer<'sendToChild'>
    case 'readChildWork':
      return host.readChildWork(
        command.sessionId,
        command.part === 'transcript'
          ? { part: 'transcript', agentId: command.agentId }
          : { part: command.part, taskId: command.taskId },
      ) satisfies Answer<'readChildWork'>
    case 'earlierHistory':
      return host.earlierHistory(
        command.sessionId,
        command.before,
        command.turns,
      ) satisfies Answer<'earlierHistory'>
    case 'targetHistory':
      return host.targetHistory(command.sessionId, command.target) satisfies Answer<'targetHistory'>
    case 'latestHistory':
      return host.latestHistory(command.sessionId) satisfies Answer<'latestHistory'>
    case 'capabilities':
      return host.capabilities() satisfies Answer<'capabilities'>
    case 'providerCatalogue':
      return host.providerCatalogue() satisfies Answer<'providerCatalogue'>
    case 'providerConnections':
      return host.providerConnections() satisfies Answer<'providerConnections'>
    case 'updateProviderConnection':
      return host.updateProviderConnection(command) satisfies Answer<'updateProviderConnection'>
    case 'profiles':
      return host.profiles() satisfies Answer<'profiles'>
    case 'checkProviderAuth':
    case 'reprovisionProviderAuth':
    case 'signInProvider':
    case 'providerLaunchChoices':
    case 'modelList':
    case 'apiKeyStatus':
    case 'setApiKey':
    case 'removeApiKey':
    case 'checkApiKey':
    case 'addProviderConnection':
    case 'addServerConnection':
    case 'removeProviderConnection':
    case 'connectionKinds':
    case 'connectionViews':
      return executeConnectionCommand(host, command)
    case 'cancelProviderSignIn':
      return (await host.cancelProviderSignIn(
        command.provider,
        command.profileId ?? DEFAULT_PROFILE_ID,
      )) satisfies Answer<'cancelProviderSignIn'>
    case 'skills':
      return (await host.skillsForAPerson(command.request)) satisfies Answer<'skills'>
    case 'agentIdentities':
      return host.agentIdentities() satisfies Answer<'agentIdentities'>
    case 'registerExternalMcpServer':
      return (await host.registerExternalMcpServer({
        name: command.name,
        url: command.url,
        reach: command.reach,
      })) satisfies Answer<'registerExternalMcpServer'>
    case 'removeExternalMcpServer':
      return (await host.removeExternalMcpServer(
        command.serverId,
      )) satisfies Answer<'removeExternalMcpServer'>
    case 'setAgentProvider':
      return (await host.setAgentProvider(
        command.profileId,
        command.provider,
      )) satisfies Answer<'setAgentProvider'>
    case 'setAgentDisplayName':
      return host.setAgentDisplayName(
        command.profileId,
        command.displayName,
      ) satisfies Answer<'setAgentDisplayName'>
    case 'readConversationIdentity':
      return host.readConversationIdentity(
        command.sessionId,
      ) satisfies Answer<'readConversationIdentity'>
    case 'readConversationIdentities':
      return host.readConversationIdentities(command) satisfies Answer<'readConversationIdentities'>
    case 'readConversationTasks':
      return host.readConversationTasks(command) satisfies Answer<'readConversationTasks'>
    case 'readAllConversationTasks':
      return host.readAllConversationTasks(command) satisfies Answer<'readAllConversationTasks'>
    case 'readConversationTitleHistory':
      return host.readConversationTitleHistory(
        command,
      ) satisfies Answer<'readConversationTitleHistory'>
    case 'renameConversation':
      return (await host.renameConversation(command, {
        kind: 'person',
      })) satisfies Answer<'renameConversation'>
    case 'setCurrentRules':
      return host.setCurrentRulesForAPerson(command) satisfies Answer<'setCurrentRules'>
    case 'takeBackWork':
      return (await host.takeBackForAPerson(command.piece, sink)) satisfies Answer<'takeBackWork'>
    case 'closeWork':
      return (await host.closeForAPerson(command.piece, sink)) satisfies Answer<'closeWork'>
    case 'resolveProviderLaunch':
      return host.resolveProviderLaunch(command) satisfies Answer<'resolveProviderLaunch'>
    case 'addHandAddedModel':
      return (await host.addHandAddedModel(
        command.provider,
        command.model,
      )) satisfies Answer<'addHandAddedModel'>
    case 'deleteHandAddedModel':
      return (await host.deleteHandAddedModel(
        command.provider,
        command.model,
      )) satisfies Answer<'deleteHandAddedModel'>
    case 'providerVersions':
      return (
        command.tryStarting === undefined
          ? host.providerVersions()
          : host.versionsAfterTrying(command.tryStarting)
      ) satisfies Answer<'providerVersions'>
    case 'providerSetup':
      return host.providerSetup() satisfies Answer<'providerSetup'>
    case 'providerUsage':
      return host.providerUsage() satisfies Answer<'providerUsage'>
    case 'keptOnThePreviousAccount':
      return host.keptOnThePreviousAccount() satisfies Answer<'keptOnThePreviousAccount'>
    case 'moveToTheCurrentAccount':
      return (await host.moveToTheCurrentAccount(
        command.connectionId,
      )) satisfies Answer<'moveToTheCurrentAccount'>
    case 'keptRules':
      return host.keptRules(command.connectionId) satisfies Answer<'keptRules'>
    case 'removeKeptRule':
      return (await host.removeKeptRule({
        provider: command.provider,
        file: command.file,
        kept: command.kept,
        connectionId: command.connectionId,
      })) satisfies Answer<'removeKeptRule'>
    case 'providerResources':
      return host.providerResources() satisfies Answer<'providerResources'>
    case 'instructAgent':
    case 'agentInstructions':
    case 'agentMethods':
    case 'agentMethodBody':
    case 'agentMethodChanges':
    case 'removeAgentMethod':
    case 'undoAgentMethod':
    case 'checkInterruptedAgentMethods':
    case 'agentOwnNotes':
    case 'agentOwnNotesUnread':
    case 'saveOwnNotes':
    case 'undoOwnNotes':
    case 'markOwnNotesSeen':
    case 'agentRulesUnread':
    case 'undoAgentRules':
    case 'markAgentRulesSeen':
    case 'agentMemory':
    case 'whatThisAgentWasGiven':
    case 'whatTheModelGot':
    case 'amendAgentMemory':
    case 'undoAgentMemory':
    case 'checkInterruptedMemory':
    case 'decideInstruction':
      return executeAgentGivenCommand(host, sink, command)
    case 'decideMcpServerRequest':
      return (await host.decideMcpServerRequest(
        command.requestId,
        command.approve,
        sink,
      )) satisfies Answer<'decideMcpServerRequest'>
    case 'removeAgent':
      return host.removeAgent(command.profileId) satisfies Answer<'removeAgent'>
    case 'archiveConversation':
      return host.archiveConversation(command.sessionId) satisfies Answer<'archiveConversation'>
    case 'restoreConversation':
      return host.restoreConversation(command.sessionId) satisfies Answer<'restoreConversation'>
    case 'checkDeleteConversation':
      return host.deleteVerdict(command.sessionId) satisfies Answer<'checkDeleteConversation'>
    case 'deleteConversation':
      return host.deleteConversation(
        command.sessionId,
        command.parts,
        sink,
      ) satisfies Answer<'deleteConversation'>
    case 'setDefaultApprovalMode':
      return host.setDefaultApprovalMode(command.mode) satisfies Answer<'setDefaultApprovalMode'>
    case 'createAgent': {
      const created = await host.createAgent(
        {
          slug: command.slug,
          provider: command.provider,
          ...(command.asAService === true ? { asAService: true as const } : {}),
          ...(command.connectionId === undefined ? {} : { connectionId: command.connectionId }),
          ...(command.model === undefined ? {} : { model: command.model }),
          ...(command.effort === undefined ? {} : { effort: command.effort }),
        },
        sink,
      )
      void host.afterALaunch(sink, { kind: 'agent', asked: command, started: created })
      return created satisfies Answer<'createAgent'>
    }
  }
}

/**
 * A sink that pushes events into one renderer and into `also`, the phone speaking as that window.
 * It is alive while either one is.
 */
export function webContentsSink(
  contents: WebContents,
  timing?: Pick<MainThreadWork, 'start'>,
  also?: Pick<RuntimeEventSink, 'send' | 'sendLiveness' | 'alive'>,
): RuntimeEventSink {
  const ownerId = sinkOwnerId(contents)
  return {
    ownerId,
    // A literal: a renderer is a surface a person can read; a destroyed one is what `alive`
    // reports.
    aPersonIsBehindIt: true,
    get alive(): boolean {
      return !contents.isDestroyed() || also?.alive === true
    },
    send(message): void {
      const finish = timing?.start('window conversation event send')
      try {
        if (!contents.isDestroyed()) contents.send(RUNTIME_EVENT_CHANNEL, message)
        also?.send(message)
      } finally {
        finish?.()
      }
    },
    sendLiveness(message): void {
      const finish = timing?.start('window liveness send')
      try {
        if (!contents.isDestroyed()) contents.send(RUNTIME_LIVENESS_CHANNEL, message)
        also?.sendLiveness(message)
      } finally {
        finish?.()
      }
    },
  }
}

/** The subset of `ipcMain` this module needs — kept structural so tests can drive it. */
export interface IpcHandleRegistrar {
  handle(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
  ): void
}

export function aCommandsKind(raw: unknown): string {
  const kind =
    typeof raw === 'object' && raw !== null ? (raw as { kind?: unknown }).kind : undefined
  return typeof kind === 'string' ? kind : 'not a command'
}

export function registerRuntimeIpc(options: {
  ipc: IpcHandleRegistrar
  host: RuntimeHost
  sinkFor: (event: IpcMainInvokeEvent) => RuntimeEventSink
  /** The page's own freeze reports, taken before any runtime command is parsed. */
  pageReceipt?: PageReceipt
}): void {
  const ipc =
    options.pageReceipt === undefined
      ? options.ipc
      : takingThePagesReports(options.ipc, options.pageReceipt)
  const listings = new WindowListingPostings()
  ipc.handle(RUNTIME_COMMAND_CHANNEL, async (event, raw) => {
    if (aCommandsKind(raw) === 'teamProfileGraph' && event.sender.isDestroyed())
      throw new Error('Window closed.')
    // 1516 · The listing a window asks for as changed rows is read as any listing is, then posted.
    const posted = aListingPostedAsk(raw)
    const command = posted === undefined ? raw : { kind: 'listConversations' }
    const run = () => executeRuntimeCommand(options.host, options.sinkFor(event), command)
    const answer = askingAs(aCommandsKind(command), run, true).catch((error: unknown) => {
      throw withoutItsClassName(error)
    })
    // Posted as it resolves, so a window's answers are numbered in the order they reach it.
    return posted === undefined
      ? answer
      : answer.then((listing) =>
          listings.post(event.sender, listing as ListingAnswer, posted.restart),
        )
  })
}

function takingThePagesReports(ipc: IpcHandleRegistrar, receipt: PageReceipt): IpcHandleRegistrar {
  return {
    handle: (channel, listener) =>
      ipc.handle(channel, (event, ...args) =>
        isAPageReport(args[0]) ? receipt.take(event, args[0]) : listener(event, ...args),
      ),
  }
}

/**
 * ipcMain.handle sends a rejection as `${name}: ${message}` and the renderer strips only a
 * `\w*Error:` prefix, so a named class is re-thrown as a plain Error with the original as `cause`.
 */
export function withoutItsClassName(error: unknown): unknown {
  // A command the server link dropped says what the composer says, not what the stream threw.
  if (error instanceof RemoteSessionDisconnected)
    return new Error(DISCONNECTED_BLOCK, { cause: error })
  if (!(error instanceof Error) || error.name === 'Error') return error
  return new Error(error.message, { cause: error })
}
