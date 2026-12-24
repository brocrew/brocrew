import { expect, it } from 'vitest'
import { FakeProviderSessions, FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { openDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { deferredRelease } from './helpers/test-timing'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { join } from 'node:path'

const scratch = hostsOverAScratchDatabase('fictional-delivery-', {
  synthetic: true,
  idsAcrossHosts: true,
})

const THINGS = ['answer-by-person', 'answer-by-agent', 'agent-message', 'person-message'] as const
const MOMENTS = ['before-provider', 'after-provider', 'link-breaks', 'quit-before-provider'] as const

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

const rows = (store: SessionStore, id: string): string[] =>
  store.events(id).map(({ event }) => {
    const row = event as unknown as Record<string, unknown>
    const said = [row.text, row.reason, row.because, row.requestId, row.state]
      .find((one) => typeof one === 'string')
    return `${event.type}${said === undefined ? '' : `(${String(said).replace(/\s+/g, ' ').slice(0, 45)})`}`
  })

for (const provider of ['claude', 'codex'] as const)
  for (const thing of THINGS)
    for (const moment of MOMENTS)
      it(`${provider} · ${thing} · ${moment}`, async () => {
        const log: string[] = []
        const window = new RecordingSink('fictional-window')
        const sessions = new FakeProviderSessions()
        const sent: string[] = []
        const handles: FakeSessionHandle[] = []
        const trap: { armed: boolean; reached: ReturnType<typeof deferredRelease>; at: number } = {
          armed: false,
          reached: deferredRelease(),
          at: 0,
        }
        const never = deferredRelease()
        let hostNumber = 1
        const runtime = () => {
          const own = hostNumber
          const one = new FakeRuntime(provider, { sessions })
          const wrap = (handle: FakeSessionHandle) => {
            handles.push(handle)
            const send = handle.send.bind(handle)
            const index = handles.length - 1
            handle.send = (async (...args: Parameters<FakeSessionHandle['send']>) => {
              const trapped = trap.armed && own === 1 && index === 1
              if (trapped) {
                trap.armed = false
                trap.at = Date.now()
                if (moment === 'before-provider' || moment === 'quit-before-provider') {
                  trap.reached.release()
                  await never.promise
                  return
                }
                await send(...args)
                sent.push(`host${own} handle${index} got: ${String(args[0]).slice(0, 90)}`)
                if (moment === 'link-breaks') {
                  trap.reached.release()
                  throw new Error('the link to the server was closed')
                }
                trap.reached.release()
                await never.promise
                return
              }
              sent.push(`host${own} handle${index} got: ${String(args[0]).slice(0, 90)}`)
              return send(...args)
            }) as typeof handle.send
            return handle
          }
          const start = one.start.bind(one)
          one.start = async (opts) => wrap(await start(opts))
          const resume = one.resume.bind(one)
          one.resume = async (ref, opts) => wrap(await resume(ref, opts))
          return one
        }
        const host = scratch.host({ createRuntime: () => runtime() })
        const cwd = scratch.folder('fictional-root-')
        const open = async (profileId: string) =>
          (await host.createSession({ provider, profileId, approvalMode: 'auto', cwd }, window))
            .sessionId
        const call = async (name: ToolName, as: string, args: object) => {
          try {
            const tool = agentToolsFor(host, as).tools.find((one) => one.name === name)!
            const answer = await tool.call(args as never)
            log.push(`${name}: ${answer.text.slice(0, 160).replace(/\s+/g, ' ')}`)
            return answer.structured as Record<string, unknown>
          } catch (error) {
            log.push(`${name} threw: ${String(error).slice(0, 200)}`)
            return {}
          }
        }
        try {
          const giver = await open('fictional-giver')
          const worker = await open('fictional-worker')
          await call('give_work', giver, {
            profile: 'fictional-worker',
            to: worker,
            title: 'Plants',
            brief: 'Water the fictional plants.',
            definition_of_done: 'They are wet.',
          })
          await pause(400)
          let question = ''
          if (thing === 'answer-by-person' || thing === 'answer-by-agent') {
            const asking = call('ask_question', worker, {
              piece: 'W1.1',
              question: 'Which plant first?',
              who_answers: thing === 'answer-by-person' ? 'a-person' : 'the-parent',
            })
            for (let i = 0; i < 20 && question === ''; i++) {
              await pause(100)
              const waiting =
                thing === 'answer-by-person'
                  ? await host.personsQueue()
                  : host.questionsWaitingOn(giver)
              const found = JSON.stringify(waiting).match(/req_[A-Za-z0-9_-]+/)
              if (found) question = found[0]
            }
            void asking
            log.push(`question id: ${question || 'NOT FOUND'}`)
            await pause(300)
          }
          sent.length = 0
          const since = new Map([
            [giver, rows(scratch.store, giver).length],
            [worker, rows(scratch.store, worker).length],
          ])
          trap.armed = true
          const startedAt = Date.now()
          const doing: Promise<unknown> =
            thing === 'agent-message'
              ? call('message_agent', giver, { agent: worker, text: 'Fictional note: use the can.' })
              : thing === 'person-message'
                ? host.send(worker, 'Fictional note from the person.', window).catch((e: unknown) => {
                    log.push(`send threw: ${String(e).slice(0, 160)}`)
                  })
                : thing === 'answer-by-person'
                  ? host
                      .respondUserInput(
                        worker,
                        question,
                        { kind: 'answer', answers: { answer: 'The fern.' } },
                        window,
                      )
                      .then((r) => log.push(`respondUserInput: ${JSON.stringify(r).slice(0, 160)}`))
                  : call('answer_question', giver, {
                      question,
                      answers: [{ part: 'answer', answer: ['The fern.'] }],
                    })
          await Promise.race([trap.reached.promise, pause(3000)])
          if (moment === 'link-breaks') await Promise.race([doing, pause(2000)])
          log.push(`the app's own part before the provider is handed the words: ${trap.at - startedAt} ms`)
          if (moment === 'quit-before-provider') {
            const quit = await Promise.race([
              host.closeAll().then(() => 'an orderly quit finished'),
              pause(4000).then(() => 'an orderly quit was still waiting after 4 s'),
            ])
            log.push(quit)
          }
          await pause(500)
          log.push(`provider of the receiver was handed: ${sent.join(' | ') || 'nothing'}`)
          const show = (when: string, store: SessionStore) => {
            log.push(`${when}, sender/answerer: ${rows(store, giver).slice(since.get(giver)!).join(' ')}`)
            log.push(`${when}, receiver: ${rows(store, worker).slice(since.get(worker)!).join(' ')}`)
          }
          show('what is left at that moment', scratch.store)
          // The next start: a copy of what the database held at that moment, a new host over it.
          const copyPath = join(scratch.dir, 'after-the-death.sqlite')
          await scratch.db.backup(copyPath)
          const copy = scratch.alsoClose(openDatabase(copyPath))
          const copyStore = createSessionStore(copy)
          hostNumber = 2
          sent.length = 0
          const later = scratch.host({ store: copyStore, createRuntime: () => runtime() })
          await later.listConversations()
          await pause(300)
          show('next start, at once', copyStore)
          await later.resumeSession(worker, window).catch((e: unknown) => {
            log.push(`reopening the receiver: ${String(e).slice(0, 160)}`)
          })
          await pause(800)
          show('next start, receiver reopened', copyStore)
          log.push(`next start, provider was handed: ${sent.join(' | ') || 'nothing'}`)
          if (thing.startsWith('answer')) {
            const decisions = copyStore
              .events(worker)
              .filter(({ event }) => event.type === 'user_decision')
              .map(({ event }) => JSON.stringify(event).slice(0, 140))
            log.push(`receiver's user_decision rows: ${decisions.join(' | ') || 'none'}`)
          }
        } finally {
          console.log(`HERE ${provider} ${thing} ${moment}\n${log.join('\n')}\nEND`)
          never.release()
        }
        expect(log.length).toBeGreaterThan(3)
      }, 40_000)
