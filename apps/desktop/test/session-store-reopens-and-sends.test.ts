import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { createAttachmentBook, draftKey } from '../src/renderer/src/lib/drafts'
import { WINDOW_MAX_EVENTS } from '../src/renderer/src/lib/transcript-window'
import { fakeBridge, hello, reply } from './lib/session-store-double'

/**
 * The renderer's session store, continued: reopening, attachments and what a send carries.
 * Split from `session-store.test.ts` with the same describe name, so every test name is unchanged.
 */

describe('the session store', () => {
  it('says why a message did not go on every return, also once the conversation runs here', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const said = 'The fictional provider could not be started.'
    bridge.startAndSend = async () => ({
      notSent: { refusedBy: 'the-start', said, launch: 'launch', running: null },
    })
    const shown = () => store.get('sess_a')?.error
    await store.look('sess_a')
    await store.startAndSend('sess_a', 'Water the garden.', [])
    expect(shown()).toBe(said)
    store.forget('sess_a')
    expect(store.get('sess_a')).toBeNull()

    // Something else started it while the person was away, and this window runs it now.
    bridge.__held.add('sess_a')
    await store.attachOpen()
    expect(store.isLive('sess_a')).toBe(true)
    expect(shown()).toBe(said)

    // A message that goes ends it, for a later return too.
    await store.send('sess_a', 'Water the garden.')
    store.forget('sess_a')
    bridge.__held.delete('sess_a')
    await store.close('sess_a')
    store.forget('sess_a')
    await store.look('sess_a')
    expect(shown()).toBeNull()
    store.dispose()
  })

  it('keeps what a started conversation said of a waiting message before the older answer came', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const held = { id: 'msg_1', kind: 'work', text: 'Water it.', since: 1, paused: true } as const
    const start = bridge.startAndSend
    await store.look('sess_a')
    bridge.startAndSend = async (input) => {
      const answer = await start(input)
      bridge.__liveness('sess_a', 'live', { queued: [held] })
      return answer
    }
    await store.startAndSend('sess_a', 'Water it.', [])
    expect(store.isLive('sess_a')).toBe(true)
    expect(store.get('sess_a')?.meta?.queued).toMatchObject([held])
    expect(store.get('sess_a')?.earlyLiveness).toBeNull()

    // A start that failed leaves nothing behind for the next one.
    await store.look('sess_b')
    bridge.startAndSend = async () => {
      bridge.__liveness('sess_b', 'live', { queued: [held] })
      throw new Error('the host said no')
    }
    await store.startAndSend('sess_b', 'Water it.', [])
    bridge.startAndSend = start
    await store.startAndSend('sess_b', 'Water it.', [])
    expect(store.isLive('sess_b')).toBe(true)
    expect(store.get('sess_b')?.meta?.queued).toEqual([])
    store.dispose()
  })

  it('⛔ …and a reopen that FAILS does not keep them in a buffer nobody reads (242 §3)', async () => {
    // ⚠️ **The other end of the hold.** `foldHeldEvents` runs on the successful path from inside
    // `adoptSession`; a refused reopen never reaches it, so without the failure branch these events
    // would be received by this window, held, and never drawn — a quieter version of the very
    // defect being fixed.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    bridge.__emit(id, 0, hello('what did we say?'))
    expect(await store.close(id)).toBe(true)

    bridge.resume = () => {
      bridge.__emit(id, 1, reply('arrived while the reopen was failing'))
      return Promise.reject(new Error('the host said no'))
    }
    // ⚑ The ledger holds both: the host writes a row before it sends it (`deliver`).
    bridge.__history.set(id, [
      { ordinal: 0, at: 1_000, event: hello('what did we say?') },
      { ordinal: 1, at: 2_000, event: reply('arrived while the reopen was failing') },
    ])
    expect(await store.resume(id)).toBeNull()

    // ⚑ **D-017b · a RECORDED record's held events are not folded into its page**: they say this
    // window is being fed the conversation, so it is looked at again, and the page it is drawn from
    // has them. ⛔ And nothing is left in the buffer.
    await vi.waitFor(() => {
      expect(bridge.__calls).toContain(`look:${id}`)
      const items = store.get(id)?.transcript.items ?? []
      expect(items.map((item) => ('text' in item ? item.text : item.kind))).toContain(
        'arrived while the reopen was failing',
      )
    })
    expect(store.get(id)?.earlyEvents).toEqual([])
    store.dispose()
  })

  it('⛔ …and does not ask the host about a session it is already being handed (242 §3)', async () => {
    // ⚠️ **The cost of holding events, kept at zero.** `askAboutUnknown` exists for a session nobody
    // ever described (172); a hand-over in flight IS the description, and asking again would spend a
    // round trip — carrying every open conversation's history window — to be told what is already on
    // its way. The bound in 172 M2 makes it one wasted trip rather than one per event, which is why
    // this is a cost rather than a storm; it is still a trip nothing needed.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    expect(await store.close(id)).toBe(true)
    const before = bridge.__calls.filter((call) => call === 'attachOpen').length

    const answer = bridge.resume
    bridge.resume = async (input) => {
      bridge.__emit(id, 1, reply('mid-handover'))
      return await answer(input)
    }
    await store.resume(id)

    expect(bridge.__calls.filter((call) => call === 'attachOpen')).toHaveLength(before)
    store.dispose()
  })

  it('…and a resume the host REFUSED still reports failure — the paired negative (149)', async () => {
    // The other half of the pair. Reporting the id is a claim that this window has the conversation
    // open; when it does not, saying so is what puts the sentence under the row the user pressed and
    // keeps the Resume there to press again.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    expect(await store.close(id)).toBe(true)
    bridge.resume = () => Promise.reject(new Error('the host said no'))

    expect(await store.resume(id)).toBeNull()
    expect(store.isLive(id)).toBe(false)
    expect(store.get(id)?.phase).toBe('recorded')
    expect(store.resumeError.value).toBe('the host said no')
    store.dispose()
  })

  it('does not call a session ended when the host refused to close it', async () => {
    // Marking it ended anyway would drop a conversation the host is still running out of the
    // list, and the only way back would be a reopen the host would then refuse.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    bridge.close = () => Promise.reject(new Error('the host said no'))

    // ⚑ **And it SAYS the host refused** (147). `reopenSignIn` closes and then reopens, and a reopen
    // on top of a close that failed attaches to the very child it was trying to leave behind — and
    // reports success. The sentence is already on the record; this boolean is what lets a caller
    // stop. The pair matters: the success case below has to answer `true`, or a caller that checked
    // it would never reopen anything.
    expect(await store.close(id)).toBe(false)

    expect(store.isLive(id)).toBe(true)
    expect(store.get(id)?.error).toBe('the host said no')
    // ⚠️ **And the word goes back to `open`** (089). `closing` is a claim about a future that is
    // not coming; a row left in it would draw a fading underline, forever, on a live conversation.
    expect(store.get(id)?.phase).toBe('open')
    store.dispose()
  })

  /**
   * ⚠️ **The window `closing` exists for** (089). Teardown drains and archives (075), and for the
   * whole of it the provider still reports `live` — `LivenessState` has no word for this. That a
   * close was asked for is a fact only this side holds, which is why the store says it rather than
   * waiting to be told (064's principle, on the way out).
   */
  it('says a session is CLOSING from the moment we ask, not when the ending lands', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    expect(store.get(id)?.phase).toBe('open')

    let release = (): void => {}
    bridge.close = () =>
      new Promise<void>((resolve) => {
        release = () => resolve()
      })
    const closing = store.close(id)
    await nextTick()

    // Mid-teardown: on its way out, and still in the open list, because it is still open.
    expect(store.get(id)?.phase).toBe('closing')
    expect(store.isLive(id)).toBe(true)

    release()
    await closing
    expect(store.get(id)?.phase).toBe('recorded')
    expect(store.isLive(id)).toBe(false)
    store.dispose()
  })

  it('says it about a session closed before the host finished opening it, too', async () => {
    // ⚠️ The case the first version of this missed (089 review): the guard read `=== 'open'`, so a
    // conversation closed while still `opening` went `starting → ended` with no closing state at
    // all — and that is the case where teardown is MOST likely to take a visible moment, because
    // the host must wait for the provider to arrive before it can stop it.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = 'sess_opening'
    const resume = bridge.resume
    let finishOpening = (): void => {}
    bridge.resume = (input) =>
      new Promise((resolve) => {
        finishOpening = () => resolve(resume(input))
      })
    const opening = store.resume(id)
    expect(store.get(id)?.phase).toBe('opening')

    let fail = (): void => {}
    bridge.close = () =>
      new Promise<void>((_resolve, reject) => {
        fail = () => reject(new Error('the host said no'))
      })
    const closing = store.close(id)
    await nextTick()
    expect(store.get(id)?.phase).toBe('closing')

    // …and a refusal puts back the phase it actually had, not a flat `open` it was never in.
    fail()
    await closing
    expect(store.get(id)?.phase).toBe('opening')
    finishOpening()
    await opening
    store.dispose()
  })

  it('sends to the session you name, not to whichever spoke last', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const first = (await store.create({ provider: 'claude' })) ?? ''
    const second = (await store.create({ provider: 'codex' })) ?? ''

    await store.send(first, 'for the first')
    await store.send(second, 'for the second')

    expect(bridge.__calls.filter((call) => call.startsWith('send'))).toEqual([
      `send:${first}`,
      `send:${second}`,
    ])
    store.dispose()
  })

  it('the USER picks interrupt-or-queue; a bare send never interrupts on its own (077)', async () => {
    // A plain send from the open composer must not silently interrupt and discard the running
    // turn’s work. The person chooses whether to queue or interrupt a mid-turn message.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    bridge.__emit(id, 0, { type: 'status', state: 'working' })

    await store.send(id, 'stop that, do this instead', 'interrupt')
    await store.send(id, 'and afterwards, this', 'queue')

    expect(bridge.__calls).toContain(`sendInterrupting:${id}`)
    expect(bridge.__calls).toContain(`queueMessage:${id}`)
    store.dispose()
  })

  it('⛔ a cancel names the MESSAGE, and the name reaches the wire (354)', async () => {
    // ⚠️ **The store is the last place the id could be dropped**, and dropping it would not fail:
    // `cancelQueuedMessage` used to be built from `SessionInput`, so a bridge call missing the field
    // would simply be a command the schema refuses one layer further out — a refusal nobody in this
    // suite would see. This is the assertion that makes the store carry it.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''

    await store.cancelQueuedMessage(id, 'msg_the_one_on_screen')

    expect(bridge.__calls).toContain(`cancelQueued:${id}:msg_the_one_on_screen`)
    // ⚑ **Non-vacuous**: the string really does carry both halves, so an id that never arrived would
    // read `…:undefined` and this would go red rather than matching on the session alone.
    expect(bridge.__calls).not.toContain(`cancelQueued:${id}:undefined`)
    store.dispose()
  })

  it('⛔ stopping one piece of background work leaves the conversation alone (248 §4)', async () => {
    // ⚠️ **`busy` is the assertion, not decoration.** `forSession` — which every other control verb
    // here goes through — raises `record.busy` for the length of the call, and that is right for
    // `interrupt`: the session IS busy, which is why you are interrupting it. This gesture leaves
    // the turn untouched, so a session that went `busy` would darken the plan's two buttons and the
    // sign-in Reopen, mid-press, on an idle conversation (737: not the composer, which `busy` never
    // reached). `094` is the dispatch about a state and its affordances disagreeing.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    const record = store.live.value.find((one) => one.sessionId === id)
    expect(record, 'the conversation this test is about').toBeDefined()

    const answer = store.stopBackgroundWork(id, 'b6uoyo82k')
    expect(record?.busy, 'the conversation is not made busy by stopping one task').toBe(false)
    await expect(answer).resolves.toBe(true)
    expect(bridge.__calls).toContain(`stopBackgroundWork:${id}:b6uoyo82k`)
    store.dispose()
  })

  it('⛔ …and a stop that FAILS says so beside the conversation (106, 118)', async () => {
    // A control that failed and said nothing is a control that cannot act pretending it can. The
    // rejection here is a real one from the real `runtimeCommandSchema` — `throughTheWire` refuses
    // an empty id — so what is under test is what the store does with a bridge that threw, not a
    // hand-built error object.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    const record = store.live.value.find((one) => one.sessionId === id)

    await expect(store.stopBackgroundWork(id, '')).resolves.toBe(false)
    expect(record?.error, 'the failure reached the session banner').toBeTruthy()
    // …and the paired positive: the conversation is still usable, which is the whole point of the
    // verb being separate from `interrupt`.
    expect(record?.busy).toBe(false)
    store.dispose()
  })

  it('🔴 a handed PATH goes down whichever branch the intent picks (216 §2)', async () => {
    // ⛔ A mutation survived the table until this existed: the store spread `attachments` onto one
    // branch and not the others, so attaching while the agent happened to be BUSY sent the words and
    // dropped the paths — the chip vanishing as if it had gone.
    const attachments = [{ path: '/work/alpha/notes.md', kind: 'file' as const, outsideCwd: false }]
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    bridge.__emit(id, 0, { type: 'status', state: 'working' })

    await store.send(id, 'interrupting', 'interrupt', attachments)
    await store.send(id, 'queueing', 'queue', attachments)

    // Every branch that was taken carried them.
    expect(bridge.__inputs).toHaveLength(2)
    expect(bridge.__inputs.every((input) => input.attachments?.length === 1)).toBe(true)
    expect(bridge.__inputs.map((input) => input.text)).toEqual(['interrupting', 'queueing'])
    store.dispose()
  })

  it('🔴 WHAT THE STORE PUTS ON THE BRIDGE CLONES — the defect 216 shipped, found live by 218', async () => {
    // ⛔ **This is what was actually broken in the running app, on both surfaces, from `3151a36`.**
    // Pressing Send with anything attached put `An object could not be cloned.` on the screen and
    // ended the session with no turn at all — the attachment never reached the host, ever.
    //
    // ⚠️ **`createAttachmentBook` keeps the staged paths in a `reactive(new Map())`**, so what a
    // composer hands back to `send` is a Vue Proxy. The store spread the ARRAY and left every
    // element a proxy; `ipcRenderer.invoke` structured-clones its payload, and that algorithm
    // refuses a Proxy by name.
    //
    // ⚑ **The two tests above pass on the broken version**, and that is the point of this one: they
    // hand the store an object LITERAL, which clones perfectly. Only a value that came out of the
    // book the app actually uses reproduces it — and only the clone algorithm itself, run over what
    // reached the bridge, can tell the two apart.
    const book = createAttachmentBook()
    book.write(draftKey('a'), [{ path: '/work/alpha/notes.md', kind: 'file', outsideCwd: false }])
    const staged = book.read(draftKey('a'))
    // The defect is present in the INPUT — if Vue ever stops proxying here this line fails and the
    // guard can be retired deliberately rather than sitting green over a problem that moved.
    expect(() => structuredClone(staged), 'a reactive read is no longer a Proxy').toThrow()

    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    await store.send(id, 'look at this', 'now', staged)

    const sent = bridge.__inputs.at(-1)?.attachments
    // 🔴 The claim: what crossed is cloneable, which is the only thing the real bridge asks of it.
    expect(() => structuredClone(sent)).not.toThrow()
    expect(sent).toEqual([{ path: '/work/alpha/notes.md', kind: 'file', outsideCwd: false }])
    store.dispose()
  })

  it('🔴 an ATTACHMENT-ONLY message is sent, not swallowed as "nothing to send"', async () => {
    // ⛔ Found in review, and it survived the mutation table until this existed: the empty-text
    // early-out guarded on the words alone, so "here, look at this" with a folder staged returned
    // `true` — reported as SENT — having sent nothing. `messageWithHandedPaths` composes exactly
    // this case (with no words it sends the block alone), so the store must let it through.
    const attachments = [{ path: '/work/alpha/src', kind: 'directory' as const, outsideCwd: false }]
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''

    expect(await store.send(id, '', 'now', attachments)).toBe(true)
    expect(bridge.__inputs).toHaveLength(1)
    expect(bridge.__inputs[0]?.attachments).toEqual(attachments)

    // ⚑ THE PAIRED NEGATIVE: nothing typed and nothing attached still short-circuits, because that
    // really is nothing to send — and returning `false` would make the caller hand an empty string
    // back to a composer the user had just cleared.
    expect(await store.send(id, '   ', 'now', [])).toBe(true)
    expect(bridge.__inputs).toHaveLength(1)
    store.dispose()
  })

  it('⛔ the double REFUSES a shape the wire refuses — the teeth on `throughTheWire` (221 §4)', async () => {
    // ⚠️ **Without this, every assertion in this file is over a fake that might be validating
    // nothing.** A wrapper that silently skipped every method would leave all 47 tests green and
    // the vacuity exactly where it was — which is the shape of the defect it was written for.
    const bridge = fakeBridge()

    // A message with no words and nothing attached: refused by the schema, as `077` always meant.
    await expect(bridge.send({ sessionId: 'sess_1', text: '' })).rejects.toThrow(
      /the wire would refuse this send/,
    )
    // …on all three send verbs, and on whitespace, which `min(1)` used to let through.
    await expect(bridge.queueMessage({ sessionId: 'sess_1', text: '  ' })).rejects.toThrow(
      /the wire would refuse this queueMessage/,
    )
    await expect(bridge.sendInterrupting({ sessionId: 'sess_1', text: '' })).rejects.toThrow(
      /the wire would refuse this sendInterrupting/,
    )
    // ⛔ …and a rule that has nothing to do with sending, so the wrapper is not a send special case:
    // an attachment path must be ABSOLUTE (216, found in review).
    await expect(
      bridge.send({
        sessionId: 'sess_1',
        text: 'look',
        attachments: [{ path: '.env', kind: 'file', outsideCwd: false }],
      }),
    ).rejects.toThrow(/absolute/)

    // ⚑ **THE PAIRED POSITIVE**: the shapes the app really sends still go straight through, so this
    // is a gate rather than a wall. Nothing above reached the recorder; both below did.
    expect(bridge.__inputs).toHaveLength(0)
    await bridge.send({ sessionId: 'sess_1', text: 'words' })
    await bridge.send({
      sessionId: 'sess_1',
      text: '',
      attachments: [{ path: '/work/alpha/src', kind: 'directory', outsideCwd: false }],
    })
    expect(bridge.__inputs).toHaveLength(2)
  })

  it('⚑ …and a send with NOTHING attached carries no such key, so the ordinary wire is unchanged', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''

    await store.send(id, 'just words')

    expect(bridge.__inputs).toEqual([{ sessionId: id, text: 'just words' }])
    store.dispose()
  })

  it('an unqualified send into a running turn QUEUES rather than interrupting (077)', async () => {
    // The race: the composer decided "idle" and the turn started before the command landed. It is
    // resolved to the non-destructive side on purpose — interrupting would throw away work nobody
    // asked to discard, on the strength of a status that changed mid-keypress.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    bridge.__emit(id, 0, { type: 'status', state: 'working' })

    await store.send(id, 'typed while it looked idle')

    expect(bridge.__calls).toContain(`queueMessage:${id}`)
    // Paired positive/negative (086): the queue call above proves something happened, and these
    // prove it was not either of the two operations that would have been wrong.
    expect(bridge.__calls).not.toContain(`sendInterrupting:${id}`)
    expect(bridge.__calls).not.toContain(`send:${id}`)
    store.dispose()
  })

  it('says whether the message GOT THROUGH, so a refusal can hand the text back (077)', async () => {
    // ⚠️ The composer clears the box on emit. Without a truthful answer here, a refused send —
    // teardown, an ended conversation, or a message already waiting — takes the user's text with
    // it. That is the "silently dropped message" the dispatch calls the worst outcome, and 077 is
    // what made it reachable by adding two new refusals.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    bridge.__emit(id, 0, { type: 'status', state: 'working' })

    expect(await store.send(id, 'this one lands', 'queue')).toBe(true)

    bridge.queueMessage = () => Promise.reject(new Error('a message is already waiting to be sent'))
    expect(await store.send(id, 'this one is refused', 'queue')).toBe(false)
    // The reason reaches the session, so the surface can say why as well as hand the text back.
    expect(store.get(id)?.error).toContain('already waiting')

    store.dispose()
  })

  it('reads the SESSION being working, not the page being read (064)', async () => {
    // ⚠️ 061 finding 5, on the send path: *"send can call the wrong bridge operation."* A reader
    // paged back into a quiet stretch of history left `record.transcript.status` at whatever that
    // stretch ended on, and the choice of bridge operation was read off it — so a message aimed at
    // a running turn went out as a plain send and the runtime refused it.
    //
    // 077 changed WHICH operation the busy case picks (queue, not interrupt) and changed nothing
    // about the rule this test exists for: the answer still comes from `control`, never from the
    // fold the reader happens to be looking at.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = 'sess_reading'
    bridge.__history.set(id, [
      { ordinal: WINDOW_MAX_EVENTS, at: 1_000, event: { type: 'status', state: 'working' } },
    ])
    const claim = bridge.claim
    bridge.claim = async (input) => {
      const answer = await claim(input)
      return { ...answer, history: { ...answer.history, hasOlder: true } }
    }
    await store.claim(id)
    bridge.__history.set(
      id,
      Array.from({ length: WINDOW_MAX_EVENTS }, (_, ordinal) => ({
        ordinal,
        at: 1_000,
        event: hello('earlier words'),
      })),
    )
    await store.loadOlder(id)
    const record = store.get(id)!
    expect(record.control).not.toBe(record.transcript)
    expect(record.control.status).toBe('working')
    expect(record.transcript.status).toBe('idle')

    await store.send(id, 'actually, do this instead')

    expect(bridge.__calls).toContain(`queueMessage:${id}`)
    // The whole point: had it read the READING fold it would have seen `idle` and sent plainly.
    expect(bridge.__calls).not.toContain(`send:${id}`)
    store.dispose()
  })

  it('takes a request off the table before it awaits anything (064)', async () => {
    // The in-flight guard used to be a `ref` inside the card, so a re-fold that remounted the card
    // handed back a fresh `false` and an already-submitted decision became clickable again (061
    // finding 8). Set on the record by the thing that actually sends, it cannot be lost that way.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''

    await store.respondPermission(id, 'req_1', { outcome: 'allow' })

    expect(store.get(id)?.requests.get('req_1')?.sent).toBe(true)
    store.dispose()
  })

  it('puts a refused request BACK on the table (064)', async () => {
    // Found by review. Making the in-flight guard durable made a FAILURE durable too: the host
    // refused the answer, so nothing echoes back on the stream, so the next re-fold rebuilds the
    // card without the note — and it would have come back with every button dead and no reason on
    // it. Before 064 a remount happened to clear the guard, which was the accident this replaces.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    bridge.respondPermission = () => Promise.reject(new Error('nope'))

    await store.respondPermission(id, 'req_1', { outcome: 'allow' })

    expect(store.get(id)?.requests.get('req_1')?.sent).toBe(false)
    store.dispose()
  })

  it('puts a failure on the session it belongs to, not on the app', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const first = (await store.create({ provider: 'claude' })) ?? ''
    const second = (await store.create({ provider: 'codex' })) ?? ''
    bridge.interrupt = () =>
      Promise.reject(new Error("Error invoking remote method 'x': Error: nope"))

    await store.interrupt(first)

    expect(store.get(first)?.error).toBe('nope')
    expect(store.get(second)?.error).toBeNull()
    expect(store.launchError.value).toBeNull()
    store.dispose()
  })

  it('puts a refused answer on the card it was meant for, and leaves it live (473)', async () => {
    // The card disables its buttons on the first click so a second cannot race it. If the refusal
    // never reached the item, that card would sit there answerable-looking and dead, and the
    // composer — which freezes while any request is unanswered — would never thaw (Slice 2 · 005).
    //
    // 🔴 **473 · the MARK changed and the delivery did not.** This fixture is a REJECTION — the
    // pre-146 shape, where `ipcMain.handle` flattened every refusal to a `.message` — so the store
    // learns nothing about whether the request was consumed. ⛔ Since `469` measured what a wrong
    // guess costs, silence is read as *not settled*: the sentence lands on the card as `refused`,
    // above buttons that are still live, instead of as a `note` that retires it.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    bridge.__emit(id, 0, {
      type: 'permission_request',
      id: 'req_1',
      kind: 'command',
      action: 'run a command',
      detail: 'ls',
      scope: {
        cwd: '/work',
        paths: [],
        networkHosts: [],
        persistence: 'once',
        amendments: [],
        availableDecisions: ['allow', 'deny'],
        underDisclosed: false,
      },
    })
    bridge.respondPermission = () =>
      Promise.reject(
        new Error("Error invoking remote method 'x': Error: request req_1 is not pending"),
      )

    await store.respondPermission(id, 'req_1', { outcome: 'allow' })

    const card = store.get(id)?.transcript.items.find((item) => item.kind === 'permission')
    expect(card).toMatchObject({ outcome: null })
    expect(card && 'refused' in card && card.refused).toBe('answer not sent. Send it again.')
    expect(store.get(id)?.error).toContain('request req_1 is not pending')
    // ⛔ The half that says which mark it got: a note is what retires a card, and this one is not
    // retired — the provider has not been told anything.
    expect(card && 'note' in card && card.note).toBeNull()
    store.dispose()
  })
})
