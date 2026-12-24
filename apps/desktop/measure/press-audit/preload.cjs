const {contextBridge} = require('electron')
const {PROVIDER_DESCRIPTORS} = require('./catalogue.cjs')
const now = Date.now()
const sessionId = 'sess_press_fixture'
const state = {is: 'active'}
const cwd = '/fictional/work'
const ref = {provider: 'claude', sessionId: 'native-fixture', cwd, rotation: 0}
const queueId = 'msg_press_fixture'
const events = [
  {type: 'user_turn', text: 'Keep working on the fictional inventory.'},
  {type: 'status', state: 'working'},
  {type: 'sub_agent', agentId: 'a4d82f4376e9dd5c5', phase: 'started', title: 'Review the fictional inventory'},
  {type: 'sub_agent', agentId: 'a4d82f4376e9dd5c5', phase: 'ended', outcome: 'completed'},
  {type: 'message_queued', messageId: queueId, kind: 'notice', text: 'Keep the fictional inventory.', appNotice: 'an-answer-to-a-question',
    answeredQuestion: {requestId: 'req_press_fixture', answeredBy: null, answer: 'Keep the fictional inventory.'}},
  {type: 'message_queued', messageId: 'msg_person_fixture', kind: 'work', text: 'An ordinary queued message for comparison.'},
]
const history = {entries: events.map((event, ordinal) => ({event, ordinal, at: now+ordinal})), from: 0, hasOlder: false, turnAligned: true}
const model = {id: 'fixture', label: 'Fixture', isDefault: true, addedBy: 'the-provider', efforts: []}
const session = {
  sessionId, provider:'claude', profileId:'brobot', cwd, ref, hasACommander: false,
  startedWithoutAWindow: false, mayHandItBack: false, handover:'attached', history,
  approvalMode:'ask', pendingApprovalMode:null, approvalNote:'approvals: ask', blanketGrants:[],
  queued: events.filter(event => event.type === 'message_queued').map(event => ({ id:event.messageId,kind:event.kind,text:event.text,since:now })), liveness:{state:'receiving',since:now},
  config:{home:cwd,homeEnv:'CLAUDE_CONFIG_DIR', model:'fixture',authNote:null,files:[]},
  settings:{model:'fixture',pendingModel:null,reasoningEffort:null,pendingReasoningEffort:null,planMode:false,pendingPlanMode:null},
  instructions:{injected:[],agentMemory:[],provider:[],refused:[],note:'',recallsReported:false,writesReported:false,composed:null},
}
const called = {conversation:sessionId,author:null,address:'W1',title:'Fictional inventory',profileFallback:false}
const listed = {...session,status:'working',running:'in-a-window',state,named:null,called,adoptedAt:null,hasTranscript:true,lastEnding:null,updatedAt:now,child:null,resumeRefusal:null}
const epoch = { run:'press-fixture',n:0 }
let seq = 0
const archivedId = 'sess_archived_fixture'
const archived = {
  id: archivedId, recordId: archivedId, provider:'claude', providerSessionId:'archived-native',
  cwd,title:'Archived fictional inventory',preview:'A moved message',createdAt:now-60000,
  updatedAt:now-20000, bytes:null, origin:'ours',onDisk:false,readable:true,derived:null,
  lastEnding:'completed', unresumableReason:null,child:null,archivedAt:now-10000,
}
const archiveEvents = [
  {type:'user_turn',text:'Fictional words moved between conversations.',
    movedFrom:{sessionId,name:'Fictional inventory',ordinal:0,requestId:'req_move_fixture'}},
]
const archiveHistory = {...history,entries:archiveEvents.map((event,ordinal)=>({event,ordinal,at:now+ordinal}))}
const calls = []
const subscriptions = new Set()
const listen = () => () => {}
const walk = () => ({rows:[],walk:'every-conversation-that-routed',ledgers:0,rowsUnread:0})
const empty = async () => []
const no = async () => null
const entries = [
  {type:'user_turn',text:'Read the fictional shelf.'},
  {type:'assistant_message',text:'A fictional child transcript.'},
]
const method = (name, answer) => async (...args) => { calls.push([name,...args]); return answer }
contextBridge.exposeInMainWorld('pressEvidence', { calls: () => calls })
contextBridge.exposeInMainWorld('api',{
  runtime:{
    attachOpen:async () => [session],
    look:async ({sessionId:id}) => { calls.push(['look',id]);return session },
    latestHistory:async ({sessionId:id}) => id === archivedId ? archiveHistory : history,
    listLibrary:async () => ({entries:[archived],matched:1,skipped:[],skippedTotal:0,
      counts:{total:1,ours:1,userHome:0,restored:0,imported:0,notImported:0,onlyHere:0,providers:[{provider:'claude',total:1}]}}),
    resolveLink:async (input) => {
      calls.push(['resolveLink',input])
      const target = JSON.stringify(input).includes(sessionId)
      return target
        ? {state:'available',kind:'conversation',title:called.title,status:'Working',opens:{sessionId}}
        : {state:'archived',kind:'conversation',title:archived.title,status:'Archived',opens:{sessionId:archivedId}}
    },
    currentEpoch:async () => epoch,
    listConversations:async () => ({resumable:[listed],unresumable:[],published:{epoch,seq:++seq,covers:{population:'listing',complete:true}}}),
    pause:async () => false, listRecentConversations:empty, listResumable:async () => [listed], listUnresumable:empty, listStarredConversations:empty,
    onEvent:(listener) => { subscriptions.add(listener); return () => subscriptions.delete(listener) },
    onLiveness:listen, onChanged:listen,onStates:listen,onLimitsDisplayChanged:listen,onProvidersChanged:listen,
    readConversationIdentities:async () => [],
    agentIdentities:async () => ({identities:[],use:[],foldersWithoutARow:[],defaultApprovalMode:'ask',defaultApprovalModeChosen:true,externalMcpServers:[]}),
    profiles:async () => ['brobot'], capabilities:async () => ({}), providerVersions:empty,
    providerCatalogue:async () => PROVIDER_DESCRIPTORS, providerConnections:empty,
    resolveProviderLaunch: async () => null,
    checkProviderAuth:async () => ({state:'usable',login:'account',expiresAt:null}),
    modelList:async ({provider}) => ({provider,standIn:null,lastPicked:null,notAsked:null,models:[model],startsOn:{model:model.id,effort:null,from:'the-providers-default'}}),
    personsQueue:no, questionsForAPerson:async () => walk(),readLimitsDisplay:no,
    workIncidentsForAPerson:async () => walk(),whatEachConversationIsWaitingOn:no, whoCalledWhom:no,
    whatIsBeingDone:async () => ({readAt:now,conversations:[]}),readWorkspace:no,
    stopLooking:async () => {},
    filesKept:async () => ({ok:true,files:[],added:[]}),
    send:method('send',undefined), queuedMessage:method('queuedMessage',undefined),
    cancelQueuedMessage:method('cancelQueuedMessage',{outcome:'cancelled'}),
    cancelQueued:method('cancelQueued',{outcome:'cancelled'}), takeBackQueuedMessage:method('takeBackQueuedMessage',{outcome:'cancelled'}),
    readChildWork:method('readChildWork',{ok:true,part:'transcript',name:'agent-fixture.jsonl',runId:null,taskId:null,text:'Fictional fixture',truncated:false,bytes:17,entries}),
  },
  updates:{read:no,onChanged:listen},
  waitingCount:{read:async () => 0,onWaitingCount:listen},
  onNavigate:listen,onClosing:listen,onLocalZone:listen,localZone:no,
  getAppInfo:async () => ({name:'BroCrew',windowTitle:'BroCrew',version:'0.0.0',step:'fixture',workspace:{name:'Fictional shelves',path:cwd,isDefault:false},build:{id:'fixture',commit:'',dirty:false,branches:null},db:{migrationsApplied:0,providerSessionCount:1}}),
})

const recoveryRow = (id,title) => ({
  id,title,agent:'Fictional worker',provider:'claude',providerName:'Claude',createdAt:now-60000,updatedAt:now,
})
contextBridge.exposeInMainWorld('recovery',{
  zone:no,onProgress:listen,onVerdict:listen,
  verdict:async () => ({kind:'history-only',database:'/fictional/copy.sqlite',gate:{
    format:'brobot-history-only',version:1,restoreId:'restore-fixture',checkpointId:'checkpoint-fixture',
    checkpointCreatedAt:new Date(now).toISOString(),installed:[],preserved:'fictional-copy',preservedFiles:[],
  }}),
  history:{
    conversations:async () => [recoveryRow(archivedId,archived.title),recoveryRow(sessionId,'Fictional inventory')],
    transcript:async (id) => {
      calls.push(['recovery.transcript',id])
      return id === archivedId ? archiveHistory.entries : history.entries
    },
  },
})
