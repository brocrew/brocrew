import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { Worker } from 'node:worker_threads'
import { cpus } from 'node:os'
import { afterAll } from 'vitest'
import { expect, it } from 'vitest'
import type { PhoneAccess } from '../src/main/phone/phone-access'
import { pastedImagesRoot, saveSentFileStream } from '../src/main/runtime/pasted-image'
import { PERSONS_PARTS, type PersonsQueue } from '../src/shared/persons-published'
import type { ListingAnswer } from '../src/shared/listing-published'
import type { RespondUserInputInput, RuntimeEventMessage } from '../src/shared/runtime-ipc'
import type { HandedPath } from '../src/shared/attachment-contracts'
import {
  askedOfAPerson,
  handover,
  nothingElseWaits,
  PENDING,
  permissionDecisionRow,
  REQUEST,
  routedPermission,
  routedProviderQuestion,
  SESSION,
} from './helpers/queue-fixtures'
import { listed, servePhoneOver } from './helpers/phone-fixtures'
import { deferred } from './helpers/test-timing'
import { phoneStarredEntry } from './helpers/phone-starred-entry'

const burners = Array.from({ length: cpus().length }, () => new Worker('while (true) {}', { eval: true }))
afterAll(() => Promise.all(burners.map((one) => one.terminate())))
for (let round = 0; round < 400; round++)
it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  `zz timing round ${round}`,
  async () => {
    const t0 = performance.now()
    const lines: string[] = []
    const log = (text: string) => lines.push(`${Math.round(performance.now() - t0)} ${text}`)
    const asked = askedOfAPerson({ requestId: 'req_fictional', askedBy: 'sess_fictional' })
    const question = routedProviderQuestion(asked, () => 'Ada', undefined, {
      raisedBy: 'this-app',
      offered: { part: 'answer', options: ['Meet the crew', 'Built together'] },
    })
    let answer: RespondUserInputInput['response'] | undefined
    const epoch = { run: 'fictional', n: 0 }
    const covered = { population: 'persons', complete: true } as const
    const data = await mkdtemp(join(tmpdir(), 'brocrew-phone-'))
    // What the Mac holds says the agent its listing names, as the real Mac's records do.
    const opened = {
      ...handover([
        {
          ordinal: 0,
          at: 1,
          event: { type: 'assistant_message', text: 'Earlier fictional reply' },
        },
      ]),
      profileId: 'worker',
    }
    const otherId = 'sess_fictional_reviewer'
    const starredId = 'sess_fictional_starred'
    const starred = phoneStarredEntry(starredId, 'Kept for later')
    let stars = [starred, phoneStarredEntry(null, 'Only on the Mac')]
    const snapshotId = 'sess_fictional_snapshot'
    const approvalId = 'sess_fictional_approval'
    const permission = PENDING[1]!
    if (permission.event.type !== 'permission_request') throw new Error('Expected a permission')
    const snapshot = {
      sessionId: snapshotId,
      asked: permission.event,
      at: permission.at,
      ordinal: permission.ordinal,
      provider: 'claude' as const,
      profileId: 'worker',
      cwd: data,
      hasACommander: false,
    }
    const approval = { ...handover(PENDING.slice(0, 1)), sessionId: approvalId }
    let snapshotApproved = false
    let transcriptReads = 0
    let approvalStarted = false
    const handoverAsked = deferred()
    let approved = false
    let partialQueue = false
    const other = {
      ...opened,
      sessionId: otherId,
      profileId: 'reviewer',
      history: {
        ...opened.history,
        entries: [
          {
            ordinal: 0,
            at: 1,
            event: { type: 'assistant_message' as const, text: 'Other fictional conversation' },
          },
        ],
      },
    }
    const listing = listed(opened, data)
    let sent: { sessionId: string; text: string; attachments: HandedPath[] } | undefined
    let refuseLook = false
    let afterSleep = false
    let listWorker = true
    let listOrdinary = true
    // The Mac publishes each change of the listing as a newer one, as the phone's list requires.
    let listingSeq = 1
    let access: PhoneAccess | undefined
    const deliver = (message: RuntimeEventMessage) => access?.publish({ kind: 'event', message })
    const host = {
      closing: false,
      providerCatalogue: () => [],
      currentEpoch: () => epoch,
      attachOpenSessions: () => {
        log('host attachOpenSessions')
        if (approvalStarted && !approved) handoverAsked.resolve()
        transcriptReads += 1
        return approvalStarted && !approved ? [approval] : []
      },
      respondPermission: (sessionId: string, requestId: string, decision: { outcome: string }) => {
        if (requestId === REQUEST && decision.outcome === 'allow') {
          if (sessionId === snapshotId) snapshotApproved = true
          if (sessionId === approvalId) approved = true
        }
        return { outcome: 'taken' }
      },
      look: (sessionId: string) => {
        transcriptReads += 1
        if (refuseLook) throw new Error('This fictional conversation is unavailable.')
        if (sessionId === otherId) return other
        if (sessionId === starredId) return { ...other, sessionId: starredId, profileId: 'keeper' }
        if (sessionId === approvalId) return approval
        if (!afterSleep) return opened
        return {
          ...opened,
          history: {
            ...opened.history,
            entries: [
              ...opened.history.entries,
              {
                ordinal: 1,
                at: 2,
                event: { type: 'assistant_message' as const, text: 'Reply during phone sleep' },
              },
            ],
          },
        }
      },
      personsQueue: (): PersonsQueue => ({
        questions: {
          rows: answer ? [] : [question],
          walk: 'every-conversation-that-routed',
          ledgers: 1,
          rowsUnread: 0,
        },
        decisions: partialQueue
          ? null
          : {
              rows:
                !approvalStarted || approved
                  ? []
                  : [
                      permissionDecisionRow(
                        routedPermission(approvalId, REQUEST, 1, SESSION),
                        () => 'Ada',
                      ),
                    ],
              walk: 'every-conversation-that-routed',
              ledgers: 1,
              rowsUnread: 0,
            },
        ...nothingElseWaits(),
        pendingCards: partialQueue
          ? null
          : [
              ...(snapshotApproved ? [] : [snapshot]),
              ...(approvalStarted && !approved
                ? [{ ...snapshot, sessionId: approvalId, routed: true as const }]
                : []),
            ],
        published: {
          epoch,
          seq: answer ? 2 : 1,
          covers: Object.fromEntries(
            PERSONS_PARTS.map((part) => [
              part,
              part === 'decisions' && partialQueue ? { ...covered, complete: false } : covered,
            ]),
          ) as PersonsQueue['published']['covers'],
        },
      }),
      listConversations: (): ListingAnswer => ({
        resumable: listOrdinary
          ? [
              ...(listWorker ? [listing] : []),
              { ...listing, sessionId: otherId, profileId: 'reviewer' },
            ]
          : [],
        unresumable: [],
        published: { epoch, seq: listingSeq, covers: { population: 'listing', complete: true } },
      }),
      listStarredConversations: () => stars,
      respondUserInput: (
        _sessionId: string,
        _requestId: string,
        response: RespondUserInputInput['response'],
      ) => {
        answer = response
        return { outcome: 'taken' }
      },
      send(
        sessionId: string,
        text: string,
        sink: { send: typeof deliver },
        attachments: HandedPath[] = [],
      ) {
        sent = { sessionId, text, attachments }
        sink.send({
          sessionId,
          ordinal: 3,
          at: 4,
          event: { type: 'user_turn', text, sent: text },
        })
      },
    }
    const queueRead = host.personsQueue
    host.personsQueue = () => {
      log('host personsQueue approvalStarted=' + String(approvalStarted) + ' approved=' + String(approved))
      return queueRead()
    }
    try {
      access = await servePhoneOver(host, {
        handFile: async (file, cwd) => [
          await saveSentFileStream(pastedImagesRoot(data), file, cwd),
        ],
      })
      const origin = new URL(access.scanUrl).origin
      expect(access.qr.startsWith('data:image/png;base64,')).toBe(true)
      const browser = await chromium.launch()
      try {
        const paired = await browser.newPage({ viewport: { width: 390, height: 844 } })
        paired.setDefaultTimeout(8_000)
        await paired.addInitScript({
          content: `
            window.WebSocket = class extends window.WebSocket {
              constructor(...args) {
                super(...args)
                window.addEventListener('test:drop-phone-link', () => this.close(), { once: true })
                if (window.testPhoneFailures > 0) {
                  window.testPhoneFailures -= 1
                  this.close()
                }
              }
            }
          `,
        })
        paired.on('websocket', (socket) => {
          log('ws open')
          socket.on('close', () => log('ws close'))
          socket.on('framereceived', (frame) => log('ws frame ' + String(frame.payload).slice(0, 50)))
        })
        paired.on('request', (request) => {
          if (new URL(request.url()).pathname !== '/api/command') return
          try {
            log('request ' + request.postDataJSON().kind)
          } catch {
            log('request ?')
          }
        })
        const steps: string[] = []
        const pageErrors: string[] = []
        paired.on('response', (reply) => {
          const path = new URL(reply.url()).pathname
          if (path.startsWith('/api/')) steps.push(`${path} ${reply.status()}`)
        })
        paired.on('pageerror', (error) => {
          steps.push(error.message)
          pageErrors.push(error.message)
        })
        const unpaired = await browser.newPage()
        const refuseUnpaired = async (data: object) => {
          const reply = await unpaired.request.post(origin + '/api/command', {
            data,
            headers: { Origin: origin },
          })
          expect(reply.status()).toBe(401)
        }
        await refuseUnpaired({ kind: 'personsQueue' })
        await refuseUnpaired({
          kind: 'respondUserInput',
          sessionId: asked.askedBy,
          requestId: asked.requestId,
          at: asked.at,
          response: { kind: 'answer', answers: { answer: ['Meet the crew'] } },
        })
        const upload = await unpaired.request.post(origin + '/api/attachment?name=unpaired.txt', {
          data: Buffer.from('Unpaired bytes'),
          headers: { Origin: origin, 'Content-Type': 'application/octet-stream' },
        })
        expect(upload.status()).toBe(401)
        expect(answer).toBeUndefined()
        await paired.goto(access.scanUrl).catch(() => {
          throw new Error('The fictional scan could not open the phone view.')
        })
        try {
          await paired.getByTitle('Mac · Connected', { exact: true }).waitFor()
        } catch {
          throw new Error(`Phone did not connect. ${steps.join('; ')}`)
        }
        expect(new URL(paired.url()).hash).toBe('')
        const waitingOnYou = paired.locator('section[aria-label="Waiting on you"]')
        const allow = waitingOnYou.locator('[data-permission-decision="allow"]')
        await paired.getByRole('button', { name: /^Waiting on you/ }).click()
        await allow.click()
        await expect.poll(() => snapshotApproved).toBe(true)
        await allow.waitFor({ state: 'hidden' })
        expect(transcriptReads).toBe(0)
        const handoverSampled = deferred()
        const releaseHandover = deferred()
        await paired.route('**/api/command', async (route) => {
          if (route.request().postDataJSON().kind !== 'attachOpen') {
            await route.continue()
            return
          }
          const response = await route.fetch()
          handoverSampled.resolve()
          await releaseHandover.promise
          await route.fulfill({ response })
        })
        try {
          log('publishing')
          approvalStarted = true
          deliver({ sessionId: approvalId, ...permission })
          access.publish({ kind: 'change', message: { what: 'persons' } })
          log('published')
          const bounded = <T,>(what: string, promise: Promise<T>) =>
            Promise.race([
              promise,
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('ZZ timed out waiting for ' + what)), 8_000),
              ),
            ])
          try {
            await bounded('the host to be asked for the open conversations', handoverAsked.promise)
            log('host asked')
            await bounded('the route to sample the phone request', handoverSampled.promise)
            log('route sampled')
          } catch (error) {
            console.log('ZZFAIL round ' + String(round) + ' ' + String(error) + ' | ' + lines.join(' ; '))
            throw error
          }
          log('attachOpen seen')
          const opens = lines.filter((one) => one.includes('ws open')).length
          const closes = lines.filter((one) => one.includes('ws close')).length
          const late = lines.filter((one) => one.includes('approvalStarted=true')).length
          const queueAt = lines.filter((one) => one.includes('host personsQueue')).map((one) => Number(one.split(' ')[0]))
          const flipAt = Number((lines.find((one) => one.includes('publishing')) ?? '0').split(' ')[0])
          const margin = queueAt.length > 0 ? flipAt - queueAt[queueAt.length - 1] : -1
          if (opens !== 1 || closes > 0 || late > 0 || margin < 8)
            console.log('ZZWEIRD round ' + String(round) + ' opens=' + String(opens) + ' closes=' + String(closes) + ' late=' + String(late) + ' margin=' + String(margin) + ' | ' + lines.join(' ; '))
          console.log('ZZMARGIN ' + String(margin))
          console.log('ZZOK round ' + String(round) + ' | ' + lines.slice(-8).join(' ; '))
          return
          await handoverSampled.promise
          deliver({
            sessionId: approvalId,
            ordinal: 2,
            at: permission.at + 1,
            event: { type: 'assistant_message', text: 'Reply during phone handover' },
          })
        } finally {
          releaseHandover.resolve()
        }
        await paired.unrouteAll({ behavior: 'wait' })
        await paired.getByRole('button', { name: /^Waiting on you/ }).click()
        const openApproval = paired.locator(`[data-cy="persons-queue-go-${approvalId}:${REQUEST}"]`)
        await openApproval.click()
        await paired.getByText('Reply during phone handover', { exact: true }).waitFor()
        await paired.getByRole('button', { name: 'Back', exact: true }).click()
        await openApproval.click()
        await paired.getByText('Reply during phone handover', { exact: true }).waitFor()
        const approvalSent = deferred()
        const releaseApproval = deferred()
        await paired.route('**/api/command', async (route) => {
          if (route.request().postDataJSON().kind === 'respondPermission') {
            approvalSent.resolve()
            await releaseApproval.promise
          }
          await route.continue()
        })
        // A card already answered here may still show, as sent, but never offers its buttons again.
        const offered = async () => (await allow.isVisible()) && (await allow.isEnabled())
        try {
          const transcript = paired.locator('section[aria-label="Conversation"]')
          await transcript.locator('[data-permission-decision="allow"]').click()
          await approvalSent.promise
          await paired.getByRole('button', { name: 'Back', exact: true }).click()
          expect(await offered()).toBe(false)
          // A read that leaves the decisions out keeps the last ones and says newer may be missing.
          const short = paired.locator('[data-cy="waiting-list-short"]')
          partialQueue = true
          access.publish({ kind: 'change', message: { what: 'persons' } })
          await short.waitFor()
          expect(await openApproval.isVisible()).toBe(true)
          expect(await offered()).toBe(false)
          partialQueue = false
          access.publish({ kind: 'change', message: { what: 'persons' } })
          await short.waitFor({ state: 'hidden' })
          await openApproval.waitFor()
          expect(await offered()).toBe(false)
        } finally {
          releaseApproval.resolve()
        }
        await paired.unrouteAll({ behavior: 'wait' })
        await expect.poll(() => approved).toBe(true)
        const option = paired.getByRole('button', { name: 'Meet the crew', includeHidden: true })
        await option.waitFor()
        const afterDrop = paired.waitForEvent('websocket')
        await paired.evaluate(`(() => {
          window.testPhoneFailures = 2
          window.dispatchEvent(new Event('test:drop-phone-link'))
        })()`)
        await afterDrop
        await paired.getByTitle('Mac · Connected', { exact: true }).waitFor()
        const reloading = deferred()
        const releaseListing = deferred()
        await paired.route('**/api/command', async (route) => {
          if (route.request().postDataJSON().kind === 'listConversations') {
            reloading.resolve()
            await releaseListing.promise
          }
          await route.continue()
        })
        const reopened = paired.waitForEvent('websocket')
        try {
          await paired.evaluate(`(() => {
            window.dispatchEvent(new Event('test:drop-phone-link'))
            window.dispatchEvent(new Event('online'))
          })()`)
          await reopened
          await reloading.promise
          await paired.getByTitle('Mac · Connected', { exact: true }).waitFor()
          expect(await option.evaluate((button) => button.closest('[inert]') !== null)).toBe(false)
        } finally {
          releaseListing.resolve()
        }
        await paired.getByTitle('Mac · Connected', { exact: true }).waitFor()
        await option.click()
        await expect
          .poll(() => answer)
          .toEqual({
            kind: 'answer',
            answers: { answer: ['Meet the crew'] },
          })
        await refuseUnpaired({ kind: 'personsQueue' })
        await paired.getByRole('button', { name: 'Conversations', exact: true }).click()
        const conversations = paired.getByRole('region', { name: 'Conversations', exact: true })
        const groups = conversations.locator('.rail-group')
        const starredGroup = conversations.locator('[data-cy="rail-section-starred"]')
        const kept = starredGroup.getByRole('button', { name: starred.title, exact: true })
        await kept.waitFor()
        expect(await groups.first().getAttribute('data-cy')).toBe('rail-section-starred')
        expect(await starredGroup.locator('[data-cy="rail-count-starred"]').textContent()).toBe('1')
        expect(await starredGroup.getByText('Only on the Mac').count()).toBe(0)
        const recent = conversations.locator('[data-cy="rail-section-recent"]')
        const reviewerRow = recent.locator(`[data-session-id="${otherId}"]`)
        await reviewerRow.waitFor()
        listOrdinary = false
        listingSeq += 1
        access.publish({ kind: 'change', message: { what: 'conversations' } })
        // A conversation leaves the list with the listing; the ones the phone holds stay, as on the
        // Mac's rail.
        await reviewerRow.waitFor({ state: 'detached' })
        await starredGroup.getByRole('button', { name: /^Starred/ }).click()
        await kept.waitFor({ state: 'hidden' })
        await starredGroup.getByRole('button', { name: /^Starred/ }).click()
        await kept.click()
        const starredPane = paired.locator('section[aria-label="Conversation"]')
        const starredHeader = starredPane.locator(
          `[data-session-id="${starredId}"] .session-header`,
        )
        await starredHeader.getByText(starred.title, { exact: true }).waitFor()
        const renamed = { ...starred, title: 'Kept for tomorrow' }
        stars = [renamed]
        access.publish({ kind: 'change', message: { what: 'conversations' } })
        await starredHeader.getByText(renamed.title, { exact: true }).waitFor()
        await starredPane.getByRole('button', { name: 'Back', exact: true }).click()
        stars = []
        access.publish({ kind: 'change', message: { what: 'starred-conversations' } })
        await starredGroup.waitFor({ state: 'detached' })
        expect(await reviewerRow.count()).toBe(0)
        listOrdinary = true
        listingSeq += 1
        access.publish({ kind: 'change', message: { what: 'conversations' } })
        const worker = conversations.getByRole('button', { name: /worker/i })
        await worker.waitFor()
        listWorker = false
        await worker.click()
        await paired.getByText('Earlier fictional reply', { exact: true }).waitFor()
        const standing = paired.locator('[data-cy="session-status"]')
        expect(await standing.getAttribute('data-standing')).toBe('idle')
        access.publish({
          kind: 'states',
          message: {
            moved: [{ conversation: SESSION, state: { is: 'idle' } }],
            kept: [],
            published: { epoch, seq: listingSeq + 1 },
          },
        })
        await expect.poll(() => standing.textContent()).toBe('Idle')
        listWorker = true
        deliver({
          sessionId: SESSION,
          ordinal: 1,
          at: 2,
          event: { type: 'assistant_message', text: 'Live fictional update' },
        })
        await paired.getByText('Live fictional update', { exact: true }).waitFor()
        await paired.getByRole('button', { name: 'Back', exact: true }).click()
        await conversations.getByRole('button', { name: /reviewer/i }).click()
        await paired.getByText('Other fictional conversation', { exact: true }).waitFor()
        deliver({
          sessionId: SESSION,
          ordinal: 2,
          at: 3,
          event: { type: 'assistant_message', text: 'While another conversation was open' },
        })
        deliver({
          sessionId: otherId,
          ordinal: 1,
          at: 2,
          event: { type: 'assistant_message', text: 'Second conversation stays live' },
        })
        await paired.getByText('Second conversation stays live', { exact: true }).waitFor()
        await paired.getByRole('button', { name: 'Back', exact: true }).click()
        await worker.click()
        await paired.getByText('While another conversation was open', { exact: true }).waitFor()
        const chooser = paired.waitForEvent('filechooser')
        await paired.getByRole('button', { name: 'Attach files' }).click()
        await (
          await chooser
        ).setFiles({
          name: 'phone-note.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('A fictional phone attachment'),
        })
        await paired.getByText('phone-note.txt', { exact: true }).waitFor()
        await paired.locator('textarea').fill('Sent from the fictional phone')
        await paired.locator('[data-cy="send-prompt"]').click()
        await expect.poll(() => sent?.text).toBe('Sent from the fictional phone')
        expect(sent?.sessionId).toBe(SESSION)
        expect(sent?.attachments).toHaveLength(1)
        expect(await readFile(sent!.attachments[0]!.path, 'utf8')).toBe(
          'A fictional phone attachment',
        )
        await paired.getByRole('button', { name: 'Back', exact: true }).click()
        await conversations.getByRole('button', { name: /reviewer/i }).click()
        await paired.getByText('Other fictional conversation', { exact: true }).waitFor()
        afterSleep = true
        const woke = paired.waitForEvent('websocket')
        await paired.evaluate("window.dispatchEvent(new Event('test:drop-phone-link'))")
        await woke
        await paired.getByText('Other fictional conversation', { exact: true }).waitFor()
        await paired.getByRole('button', { name: 'Back', exact: true }).click()
        await paired.getByTitle('Mac · Connected', { exact: true }).waitFor()
        await worker.click()
        await paired.getByText('Reply during phone sleep', { exact: true }).waitFor()
        await paired.getByRole('button', { name: 'Back', exact: true }).click()
        await conversations.waitFor()
        await paired.getByRole('button', { name: /^\d+ working$/ }).click()
        refuseLook = true
        const restoredSocket = paired.waitForEvent('websocket')
        await paired.evaluate("window.dispatchEvent(new Event('test:drop-phone-link'))")
        await restoredSocket
        await paired.getByTitle('Mac · Connected', { exact: true }).waitFor()
        await paired.getByRole('button', { name: 'Back', exact: true }).click()
        await conversations.waitFor()
        expect(pageErrors).toEqual([])
        await access.stop()
        await paired.getByTitle('Mac · Disconnected', { exact: true }).waitFor()
      } finally {
        await browser.close()
      }
    } finally {
      await access?.stop()
      await rm(data, { recursive: true, force: true })
    }
  },
  30_000,
)

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'shows cards answered on the Mac as answered, and walks Back, scroll and focus at phone size',
  async () => {
    const permission = PENDING[1]!
    if (permission.event.type !== 'permission_request') throw new Error('Expected a permission')
    const asked = permission.event
    const data = await mkdtemp(join(tmpdir(), 'brocrew-phone-'))
    const epoch = { run: 'fictional', n: 0 }
    const staleId = 'sess_fictional_stale'
    const noLongerWaiting = 'the agent is no longer waiting for an answer to this'
    // What the Mac holds says the agent its listing names, as the real Mac's records do.
    const opened = {
      ...handover([
        ...Array.from({ length: 40 }, (_, n) => ({
          ordinal: n,
          at: n + 1,
          event: { type: 'assistant_message' as const, text: `Fictional reply ${n + 1}` },
        })),
        { ...permission, ordinal: 40 },
      ]),
      profileId: 'worker',
    }
    const reviewerId = 'sess_fictional_reviewer'
    const reviewer = {
      ...handover([
        {
          ordinal: 0,
          at: 1,
          event: { type: 'assistant_message', text: 'Reviewer fictional reply' },
        },
      ]),
      sessionId: reviewerId,
      profileId: 'reviewer',
    }
    const brokenId = 'sess_fictional_broken'
    let brokenLooks = 0
    const answeredOnTheMac = new Set<string>()
    const unlisted = new Set<string>()
    const answers: string[] = []
    const question = routedProviderQuestion(
      askedOfAPerson({ requestId: 'req_fictional_note', askedBy: 'sess_fictional_asker' }),
      () => 'Ada',
      undefined,
      { raisedBy: 'this-app', offered: { part: 'answer', options: ['Ship the note'] } },
    )
    let askQuestion = false
    let questionsLeftOut = false
    const walk = {
      rows: [],
      walk: 'every-conversation-that-routed' as const,
      ledgers: 1,
      rowsUnread: 0,
    }
    const host = {
      closing: false,
      providerCatalogue: () => [],
      currentEpoch: () => epoch,
      attachOpenSessions: () => [],
      look: (sessionId: string) => {
        if (sessionId === brokenId) {
          brokenLooks += 1
          throw new Error('This fictional conversation is unavailable.')
        }
        return sessionId === reviewerId ? reviewer : opened
      },
      personsQueue: (): PersonsQueue => ({
        questions: questionsLeftOut ? null : { ...walk, rows: askQuestion ? [question] : [] },
        decisions: walk,
        ...nothingElseWaits(),
        pendingCards: [staleId, SESSION]
          .filter((sessionId) => !unlisted.has(sessionId))
          .map((sessionId) => ({
            sessionId,
            asked,
            at: permission.at,
            ordinal: sessionId === SESSION ? 40 : permission.ordinal,
            provider: 'claude' as const,
            profileId: 'worker',
            cwd: data,
            hasACommander: false,
          })),
        published: {
          epoch,
          seq: 1,
          covers: Object.fromEntries(
            PERSONS_PARTS.map((part) => [
              part,
              { population: 'persons', complete: !(questionsLeftOut && part === 'questions') },
            ]),
          ) as PersonsQueue['published']['covers'],
        },
      }),
      listConversations: (): ListingAnswer => ({
        resumable: [
          listed(opened, data),
          {
            ...listed(opened, data),
            sessionId: reviewerId,
            profileId: 'reviewer',
            state: { is: 'active' } as const,
            named: { label: 'W5', title: 'Illustration notes' },
          },
          { ...listed(opened, data), sessionId: brokenId, profileId: 'broken' },
        ],
        unresumable: [],
        published: { epoch, seq: 1, covers: { population: 'listing', complete: true } },
      }),
      processMemory: () => ({
        conversations: [{ conversation: reviewerId, bytes: 314 * 1024 ** 2 }],
      }),
      respondPermission: (sessionId: string) => {
        answers.push(sessionId)
        return answeredOnTheMac.has(sessionId)
          ? { outcome: 'refused', reason: noLongerWaiting, stillOpen: false }
          : { outcome: 'taken' }
      },
    }
    let access: PhoneAccess | undefined
    // Each check is soft, so one red run names every gap at once.
    const soon = async (check: () => Promise<boolean>): Promise<boolean> => {
      for (let tries = 0; tries < 30; tries += 1) {
        if (await check()) return true
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      return false
    }
    try {
      access = await servePhoneOver(host, {
        handFile: async (file, cwd) => [
          await saveSentFileStream(pastedImagesRoot(data), file, cwd),
        ],
      })
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        const pageErrors: string[] = []
        phone.on('pageerror', (error) => pageErrors.push(error.message))
        await phone.goto(access.scanUrl)
        await phone.getByTitle('Mac · Connected', { exact: true }).waitFor()
        const phoneUrl = phone.url()
        const waitingCard = (sessionId: string) =>
          phone
            .locator('section[aria-label="Waiting on you"]')
            .locator(`[data-cy="attention-request-${sessionId}"]`)
        await waitingCard(staleId).waitFor()
        await waitingCard(SESSION).waitFor()
        expect
          .soft(
            await phone.getByRole('button', { name: 'Waiting on you 2', exact: true }).isVisible(),
            'the bottom tab counts what waits',
          )
          .toBe(true)

        answeredOnTheMac.add(staleId)
        unlisted.add(staleId)
        const lateAnswer = phone.waitForResponse((response) => {
          const request = response.request()
          return (
            request.method() === 'POST' &&
            new URL(response.url()).pathname === '/api/command' &&
            request.postDataJSON().kind === 'respondPermission'
          )
        })
        await waitingCard(staleId).locator('[data-permission-decision="allow"]').click()
        expect(await (await lateAnswer).json()).toEqual({
          value: { outcome: 'refused', reason: noLongerWaiting, stillOpen: false },
        })
        await waitingCard(staleId).waitFor({ state: 'hidden' })
        await phone.getByRole('button', { name: 'Waiting on you 1', exact: true }).waitFor()
        expect(await waitingCard(SESSION).isVisible()).toBe(true)
        expect(await phone.getByText(noLongerWaiting, { exact: true }).count()).toBe(0)
        expect(answers).toEqual([staleId])

        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        const list = phone.getByRole('region', { name: 'Conversations', exact: true })
        const workerRow = list.getByRole('button', { name: /worker/i })
        await workerRow.focus()
        await phone.keyboard.press('Enter')
        const conversation = phone.locator('section[aria-label="Conversation"]')
        await conversation.getByText('Fictional reply 40', { exact: true }).waitFor()
        expect
          .soft(
            await soon(async () =>
              phone
                .evaluate(
                  `document.querySelector('section[aria-label="Conversation"]').contains(document.activeElement)`,
                )
                .then((inside) => inside === true),
            ),
            'focus follows a conversation opened from the keyboard',
          )
          .toBe(true)

        const draft = conversation.locator('textarea')
        const onScreen = async (height: number): Promise<boolean> => {
          const box = await draft.boundingBox()
          return box !== null && box.y >= 0 && box.y + box.height <= height
        }
        expect.soft(await soon(() => onScreen(844)), 'the composer is on screen').toBe(true)
        expect
          .soft(
            await conversation
              .locator('[data-cy="transcript"]')
              .evaluate((stream) => stream.scrollHeight > stream.clientHeight),
            'the transcript scrolls inside its pane',
          )
          .toBe(true)

        const allowHere = conversation.locator('[data-permission-decision="allow"]')
        await allowHere.waitFor()
        access.publish({
          kind: 'event',
          message: {
            sessionId: SESSION,
            ordinal: 41,
            at: 42,
            event: {
              type: 'user_decision',
              requestId: asked.id,
              outcome: 'allow',
              by: { who: 'a-person' },
            },
          },
        })
        await allowHere.waitFor({ state: 'hidden' })
        await draft.fill('Kept on Back')
        await phone.setViewportSize({ width: 390, height: 520 })
        expect
          .soft(await soon(() => onScreen(520)), 'the composer stays above the keyboard')
          .toBe(true)
        await phone.setViewportSize({ width: 390, height: 844 })
        const backFromConversation = conversation.getByRole('button', { name: 'Back', exact: true })
        await backFromConversation.click()
        await phone.getByRole('button', { name: /^Waiting on you/ }).click()
        expect
          .soft(
            await soon(async () => (await waitingCard(SESSION).count()) === 0),
            'a card answered on the Mac leaves Waiting on you',
          )
          .toBe(true)
        expect(answers).toEqual([staleId])

        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        const status = phone.getByRole('region', { name: 'Status', exact: true })
        const openStatus = phone.getByRole('button', { name: /^\d+ working$/ })
        await openStatus.click()
        await status.waitFor()
        await phone.goBack()
        expect
          .soft(
            await soon(async () => phone.url() === phoneUrl && (await list.isVisible())),
            'phone Back from Status returns to the list',
          )
          .toBe(true)
        await phone.goForward()
        await status.waitFor()
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await list.waitFor()

        // Browser history visits the conversation, list, and Status via visible navigation.
        await workerRow.click()
        const workerReply = conversation.getByText('Fictional reply 40', { exact: true })
        await workerReply.waitFor()
        expect.soft(await draft.inputValue(), 'Back keeps the draft').toBe('Kept on Back')
        await phone.goBack()
        expect
          .soft(
            await soon(() => list.isVisible()),
            'phone Back from a conversation returns to the list',
          )
          .toBe(true)
        await phone.goBack()
        expect
          .soft(await soon(() => status.isVisible()), 'Back through the list returns to Status')
          .toBe(true)
        await phone.goForward()
        await list.waitFor()
        await phone.goForward()
        expect
          .soft(
            await soon(() => workerReply.isVisible()),
            'Forward restores the worker conversation',
          )
          .toBe(true)
        await backFromConversation.click()
        await list.waitFor()

        const reviewerRow = list.locator(`[data-cy="open-session-${reviewerId}"]`)
        expect(await reviewerRow.getAttribute('aria-label')).toBe('W5 · Illustration notes')
        // Its title reads as the Mac's rail row reads it: the work's label, then its title.
        await reviewerRow.getByText('W5 · Illustration notes', { exact: true }).click()
        const reviewerReply = conversation.getByText('Reviewer fictional reply', { exact: true })
        await reviewerReply.waitFor()
        await phone.goBack()
        await list.waitFor()
        await phone.goForward()
        expect
          .soft(
            await soon(
              async () => (await reviewerReply.isVisible()) && !(await workerReply.isVisible()),
            ),
            'Forward restores the reviewer conversation',
          )
          .toBe(true)
        await backFromConversation.click()
        await list.waitFor()

        await list.getByRole('button', { name: /broken/i }).click()
        await expect.poll(() => brokenLooks).toBe(1)
        await list.waitFor()
        await phone.goBack()
        await list.waitFor()
        await phone.goForward()
        expect
          .soft(await soon(() => list.isVisible()), 'history keeps a failed open on the list')
          .toBe(true)
        expect(brokenLooks).toBe(1)
        await workerRow.click()
        await workerReply.waitFor()
        expect
          .soft(await draft.inputValue(), 'a failed open keeps the earlier draft')
          .toBe('Kept on Back')
        await backFromConversation.click()

        // A read that leaves the questions out keeps the last ones, saying newer may be missing.
        askQuestion = true
        access.publish({ kind: 'change', message: { what: 'persons' } })
        await phone.getByRole('button', { name: /^Waiting on you/ }).click()
        const option = phone.getByRole('button', { name: 'Ship the note', includeHidden: true })
        await option.waitFor()
        const staleLine = phone.locator('[data-cy="waiting-list-short"]')
        questionsLeftOut = true
        access.publish({ kind: 'change', message: { what: 'persons' } })
        expect
          .soft(await soon(() => staleLine.isVisible()), 'a part left out says it may be short')
          .toBe(true)
        expect.soft(await option.isVisible(), 'a part left out keeps its last answer').toBe(true)
        questionsLeftOut = false
        access.publish({ kind: 'change', message: { what: 'persons' } })
        expect
          .soft(await soon(async () => !(await staleLine.isVisible())), 'a full read clears it')
          .toBe(true)
        await option.waitFor()

        // Status: large figures, then each agent open by name, as the Mac's usage panel lists them.
        await openStatus.click()
        const agentRow = status.locator('[data-cy^="usage-row-"]').first()
        await agentRow.waitFor()
        expect
          .soft(
            await agentRow.locator('.who strong').textContent(),
            'an agent row leads with its name',
          )
          .toBe('reviewer')
        expect
          .soft(
            Number(
              await phone.evaluate(
                `parseFloat(getComputedStyle(document.querySelector('section[aria-label="Status"] dd')).fontSize)`,
              ),
            ),
            'the totals are large figures',
          )
          .toBeGreaterThanOrEqual(24)
        expect(pageErrors).toEqual([])
      } finally {
        await browser.close()
      }
    } finally {
      await access?.stop()
      await rm(data, { recursive: true, force: true })
    }
  },
  30_000,
)
