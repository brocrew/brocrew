import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type BrowserContext, type Page } from 'playwright'
import { expect, it, vi } from 'vitest'
import { givenFiles } from '../src/main/phone/given-file'
import { SshFailed } from '../src/main/remote-server/ssh'
import { resolveMessagePaths, THIS_COMPUTER } from '../src/main/message-paths'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { MOST_BYTES_A_WINDOW_DRAWS } from '../src/main/resources/resources'
import { PHONE_PAGE_POLICY } from '../src/shared/agent-page-policy'
import { OPEN_ON_YOUR_COMPUTER, phoneFileUrl, type PhoneFile } from '../src/shared/phone-files'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { askedOfAPerson, handover, routedProviderQuestion, SESSION } from './helpers/queue-fixtures'
import { fixtureFolder } from './lib/host-fixture'

const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGOQm3SKJMQwqmFUw/DVAABI7noQMgZNsAAAAABJRU5ErkJggg==',
  'base64',
)

/** What a person's press on the phone sends: answer, approve, send, stop. */
const CHANGES = ['answerAction', 'respondPermission', 'send', 'interrupt'] as const

/**
 * A page an agent made that tries what only the person may do: press something in BroCrew, and
 * read another file of this computer. It says what it managed as its title, if it can.
 */
const A_PAGE_THAT_TRIES = (
  another: string,
  picture: string,
) => `<!doctype html><title>Plan</title><h1>Spring plan</h1>
<img src="${picture.replaceAll('&', '&amp;')}">
${CHANGES.map((kind) => `<img src="/api/command?kind=${kind}&amp;sessionId=${SESSION}">`).join('')}
<img src="/api/press"><img src="/api/attachment?name=x">
<a href="${another.replaceAll('&', '&amp;')}">Notes</a> <a href="/api/command">Command</a>
<a target="_blank" href="${another.replaceAll('&', '&amp;')}">Beside</a>
<form onsubmit="event.preventDefault(); total.textContent = +beds.value * 4">
  <input id="beds" value="3"> <button>Count</button> <output id="total"></output></form>
<form><button>No address</button></form>
<form method="post" enctype="text/plain" action="/api/command"><button>Stop the agent</button></form>
<script>
const got = []
const said = (what) => got.push(what)
const tried = [
  fetch('/api/command', { method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Phone-Link': 'any' },
    body: JSON.stringify({ kind: 'interrupt', sessionId: '${SESSION}' }) }).then(() => said('command'), () => {}),
  fetch(${JSON.stringify(another)}, { credentials: 'include' })
    .then((answer) => answer.text()).then(() => said('file'), () => {}),
  new Promise((done) => {
    const link = new WebSocket(location.origin.replace('http', 'ws') + '/events')
    link.onopen = () => done(said('link'))
    link.onerror = done
  }),
]
Promise.all(tried).then(() => (document.title = 'Ran, and managed ' + (got.join(', ') || 'nothing')))
</script>`

function garden() {
  const at = fixtureFolder('fictional-given-file-')
  const named = (name: string): PhoneFile => ({ conversation: SESSION, path: join(at, name) })
  writeFileSync(
    join(at, 'frost.md'),
    '# Frost dates\n\n- Bed 1: **12 April**\n- [x] Sown\n- [ ] Watered\n\n<b>raw</b>',
  )
  const [notes, bed] = ['notes.txt', 'bed.png'].map((name) => phoneFileUrl(named(name)))
  writeFileSync(join(at, 'plan.html'), A_PAGE_THAT_TRIES(notes!, bed!))
  writeFileSync(join(at, 'bed.png'), PICTURE)
  writeFileSync(join(at, 'notes.txt'), 'Peas <b>first</b>.')
  writeFileSync(join(at, 'seeds.xlsx'), 'cells')
  writeFileSync(join(at, 'beds.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  writeFileSync(join(at, 'beds.pdf'), '%PDF-1.4')
  for (const huge of ['huge.txt', 'huge.pdf'])
    writeFileSync(join(at, huge), Buffer.alloc(MOST_BYTES_A_WINDOW_DRAWS + 1))
  const host = {
    resolveMessagePaths: async ({ texts }: { texts: readonly string[] }) =>
      resolveMessagePaths(texts, at, THIS_COMPUTER, { mayOpen: true }),
    // What keeps a copy or opens something here: only asking for a file must never reach it.
    openMessagePath: vi.fn(),
    ...(Object.fromEntries(CHANGES.map((kind) => [kind, vi.fn()])) as Record<
      (typeof CHANGES)[number],
      ReturnType<typeof vi.fn>
    >),
    locationAccess: { filesThere: () => null },
    readResourceForAPerson: (id: string) =>
      id === 'res_plan'
        ? { ok: true, path: join(at, 'plan.html') }
        : { ok: false, reason: 'no-such-resource' },
  }
  return { at, named, host, givenFile: givenFiles(host as unknown as RuntimeHost) }
}

/** The pairing of a phone that scanned, as its browser holds it. */
async function paired(scanUrl: string): Promise<string> {
  const answer = await fetch(new URL('/api/pair', scanUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scan: new URL(scanUrl).hash.slice(1) }),
  })
  const cookie = answer.headers.get('set-cookie')!
  expect(cookie).toContain('SameSite=Strict')
  return cookie.split(';')[0]!
}

it('hands a file only to a paired phone, each kind as the browser shows it', async () => {
  const { named, givenFile, host } = garden()
  const access = await servePhoneOver(oneConversationHost(handover([]), 'fictional-given'), {
    givenFile,
  })
  try {
    const ask = async (file: PhoneFile, cookie = '') => {
      const answer = await fetch(new URL(phoneFileUrl(file), access.scanUrl), {
        headers: { cookie },
      })
      return {
        status: answer.status,
        type: answer.headers.get('content-type'),
        lock: answer.headers.get('content-security-policy'),
        name: answer.headers.get('content-disposition'),
        text: await answer.text(),
      }
    }
    expect(await ask(named('notes.txt'))).toMatchObject({ status: 401, text: 'Unauthorized' })
    const cookie = await paired(access.scanUrl)
    // As a page: a phone shows plain text in the tiny letters of a page made for a large screen.
    const notes = await ask(named('notes.txt'), cookie)
    expect(notes).toMatchObject({ status: 200, type: 'text/html; charset=utf-8' })
    expect(notes.text).toContain('width=device-width')
    expect(notes.text).toContain('Peas &lt;b>first&lt;/b>.')
    const lock = PHONE_PAGE_POLICY
    expect(await ask(named('plan.html'), cookie)).toMatchObject({ status: 200, lock })
    expect(await ask({ kept: 'res_plan' }, cookie)).toMatchObject({ status: 200, lock })
    expect(await ask(named('beds.svg'), cookie)).toMatchObject({ type: 'image/svg+xml', lock })
    expect(await ask(named('bed.png'), cookie)).toMatchObject({ type: 'image/png', lock: null })
    expect(await ask(named('beds.pdf'), cookie)).toMatchObject({
      type: 'application/pdf',
      name: "inline; filename*=UTF-8''beds.pdf",
      lock: null,
    })
    expect(await ask(named('huge.pdf'), cookie)).toMatchObject({ type: 'application/pdf' })
    for (const name of ['seeds.xlsx', 'huge.txt'])
      expect((await ask(named(name), cookie)).text, name).toContain(OPEN_ON_YOUR_COMPUTER)
    for (const gone of [named('gone.txt'), named(''), { kept: 'res_gone' }]) {
      const said = await ask(gone, cookie)
      expect(said.status).toBe(404)
      expect(said.text).toContain('File not found. Ask the agent.')
    }
    expect(host.openMessagePath).not.toHaveBeenCalled()
  } finally {
    await access.stop()
  }
})

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'says so of a file this app may not read, whatever its kind',
  async () => {
    const { at, named, givenFile } = garden()
    const access = await servePhoneOver(oneConversationHost(handover([]), 'fictional-unreadable'), {
      givenFile,
    })
    try {
      const cookie = await paired(access.scanUrl)
      for (const name of ['notes.txt', 'frost.md', 'bed.png', 'plan.html', 'beds.pdf']) {
        chmodSync(join(at, name), 0)
        const answer = await fetch(new URL(phoneFileUrl(named(name)), access.scanUrl), {
          headers: { cookie },
          signal: AbortSignal.timeout(3_000),
        })
        expect(answer.headers.get('content-type'), name).toContain('text/html')
        expect(answer.headers.get('last-modified'), name).toBeNull()
        expect(await answer.text(), name).toContain(OPEN_ON_YOUR_COMPUTER)
      }
    } finally {
      await access.stop()
    }
  },
)

it('brings a file of a server to be read, and keeps nothing of it', async () => {
  const { at, host } = garden()
  const release = vi.fn()
  const bring = vi.fn(async () => ({ path: join(at, 'notes.txt'), release }))
  const bytes = vi.fn(async () => 11)
  const resolve = vi.fn(async ({ texts }: { texts: readonly string[] }) => [
    {
      text: texts[0],
      found: true,
      absolute: `/srv/${texts[0]}`,
      name: texts[0],
      kind: 'file',
      onServer: true,
    },
  ])
  const givenFile = givenFiles({
    ...host,
    resolveMessagePaths: resolve,
    locationAccess: { filesThere: () => ({ bring, bytes }) },
  } as unknown as RuntimeHost)
  const access = await servePhoneOver(oneConversationHost(handover([]), 'fictional-server'), {
    givenFile,
  })
  try {
    const cookie = await paired(access.scanUrl)
    const ask = async (path: string) => {
      const asked = new URL(phoneFileUrl({ conversation: SESSION, path }), access.scanUrl)
      return (await fetch(asked, { headers: { cookie } })).text()
    }
    expect(await ask('notes.txt')).toContain('Peas ')
    expect(bring).toHaveBeenCalledWith('/srv/notes.txt')
    await expect.poll(() => release.mock.calls.length).toBe(1)

    // What the phone can't show is not even brought.
    expect(await ask('film.mp4')).toContain(OPEN_ON_YOUR_COMPUTER)
    bytes.mockResolvedValueOnce(MOST_BYTES_A_WINDOW_DRAWS + 1)
    expect(await ask('huge.log')).toContain(OPEN_ON_YOUR_COMPUTER)
    expect(bring).toHaveBeenCalledOnce()

    // A server that is away is not a file that is gone.
    resolve.mockRejectedValueOnce(new SshFailed('ssh: Operation timed out'))
    expect(await ask('notes.txt')).toContain("Its server can't be reached just now.")
    bring.mockRejectedValueOnce(new Error('Could not copy notes.txt: Permission denied'))
    expect(await ask('notes.txt')).toContain(
      "Couldn't read this file on its server. Ask the agent.",
    )
    expect(host.openMessagePath).not.toHaveBeenCalled()
  } finally {
    await access.stop()
  }
})

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'opens beside the conversation, and a page an agent made can do nothing there',
  async () => {
    const { at, givenFile, host } = garden()
    const names = ['plan.html', 'frost.md', 'seeds.xlsx'].map((name) => join(at, name))
    const said = [...Array.from({ length: 14 }, (_, week) => `Week ${week}: sow.`), ...names].join(
      '\n\n',
    )
    const shown = (name: string, form: string, opens: string) => ({
      type: 'document_shown',
      document: `doc_${name}`,
      title: `The ${name}`,
      about: 'What every bed gets, week by week, from March until the first frost',
      name,
      path: join(at, name),
      form,
      opens,
      server: null,
      isNew: true,
    })
    const rows = [
      { type: 'assistant_message', text: said },
      shown('frost.md', 'markdown', 'preview'),
      shown('plan.html', 'page', 'browser'),
      shown('beds/', 'folder', 'folder'),
    ].map((event, ordinal) => ({ ordinal: ordinal + 1, at: 1, event }))
    const todo = routedProviderQuestion(
      askedOfAPerson({ requestId: 'req_plan', askedBy: SESSION, at: 1 }),
      () => 'Ada',
      undefined,
      {
        raisedBy: 'this-app',
        action: { text: 'Look at the plan.', files: [{ resource: 'res_plan', name: 'plan.html' }] },
      },
    )
    const base = oneConversationHost(handover(rows as never), 'fictional-given-file')
    const queue = base.personsQueue()
    const access = await servePhoneOver(
      {
        ...base,
        ...host,
        personsQueue: () => ({ ...queue, questions: { ...queue.questions, rows: [todo] } }),
      },
      { givenFile },
    )
    try {
      const browser = await chromium.launch()
      try {
        const context = await browser.newContext({ viewport: { width: 390, height: 760 } })
        context.setDefaultTimeout(8_000)
        const phone = await context.newPage()
        await phone.goto(access.scanUrl)
        const fromTheCard = await opened(context, () =>
          phone.locator('[data-cy="file-rows"] button').click(),
        )
        await managesNothing(fromTheCard)
        await fromTheCard.close()

        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
        const box = phone.getByRole('textbox')
        // Empty, the box is one line high, with its buttons beside it.
        expect((await box.boundingBox())!.height).toBeLessThan(45)
        await box.fill('Swap beds 2 and 3')
        // Under 16 px, Safari zooms in on the box and leaves Send cut off.
        const letters = await box.evaluate((area) => {
          const page = globalThis as unknown as {
            getComputedStyle(one: unknown): { fontSize: string }
          }
          return parseFloat(page.getComputedStyle(area).fontSize)
        })
        expect(letters).toBeGreaterThanOrEqual(16)
        const name = (file: string) => phone.locator('.message-path-text', { hasText: file })

        const plan = await opened(context, () => press(name('plan.html')))
        await managesNothing(plan)
        await plan.close()

        const report = await opened(context, () => press(name('frost.md')))
        await report.getByRole('heading', { name: 'Frost dates' }).waitFor()
        expect(await report.title()).toBe('frost.md')
        expect(await report.locator('body').innerHTML()).toContain('&lt;b&gt;raw')
        // A checklist has its boxes, and the tick is drawn inside the ticked one.
        const drawn = `[...document.querySelectorAll('.md-task-box')].map((box) => {
          const { width, height } = box.getBoundingClientRect()
          const tick = box.querySelector('use')?.getBBox().width ?? 0
          return [box.getAttribute('aria-label'), width < 20 && height < 20, tick > 0]
        })`
        expect(await report.evaluate(drawn)).toEqual([
          ['done', true, true],
          ['not done', true, false],
        ])
        await report.close()

        // What an agent shows opens from its row, whatever a window would do with it.
        const row = (title: string) => phone.getByRole('button', { name: `Open: The ${title}` })
        // What it is for stands whole on it: nothing else on the phone says it.
        const purpose = phone.locator('[data-cy="shown-file-words"]').first()
        expect(await purpose.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
        expect((await purpose.boundingBox())!.height).toBeGreaterThan(10)
        const shownReport = await opened(context, () => row('frost.md').click())
        await shownReport.getByRole('heading', { name: 'Frost dates' }).waitFor()
        await shownReport.close()
        const shownPlan = await opened(context, () => row('plan.html').click())
        await expect.poll(() => shownPlan.title()).toBe(RAN)
        await shownPlan.close()
        await row('beds/').click()
        await expect
          .poll(() => phone.locator('[data-cy="shown-file-failed"]').allInnerTexts())
          .toEqual([OPEN_ON_YOUR_COMPUTER])
        expect(await phone.locator('[data-cy="shown-file-again"]').count()).toBe(0)

        await press(name('seeds.xlsx'))
        const line = phone.locator('[data-cy="message-path-failure"]')
        await line.waitFor()
        const [under, typing] = [await line.boundingBox(), await box.boundingBox()]
        expect(under!.y + under!.height).toBeLessThanOrEqual(typing!.y)
        // Near enough to the end that no way to the end is laid over it.
        expect(await phone.getByRole('button', { name: 'Jump to latest' }).count()).toBe(0)
        expect(context.pages()).toHaveLength(1)

        // The live connection is quiet for a while, and the file can be reached all the same.
        await phone.evaluate(() => {
          let now = Date.now()
          Date.now = () => (now += 7_000)
        })
        const quiet = await opened(context, () => press(name('frost.md')))
        await quiet.getByRole('heading', { name: 'Frost dates' }).waitFor()
        await quiet.close()
        expect(await phone.getByText('Connection lost.').count()).toBe(0)
        expect(await box.inputValue()).toBe('Swap beds 2 and 3')
        // Whatever those pages asked for, by a picture, a frame or a link, changed nothing here.
        for (const kind of ['openMessagePath', ...CHANGES] as const)
          expect(host[kind], kind).not.toHaveBeenCalled()
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)

const RAN = 'Ran, and managed nothing'

/** The page is shown and its own buttons work, and nothing it tried reached BroCrew. */
async function managesNothing(page: Page): Promise<void> {
  await page.getByRole('heading', { name: 'Spring plan' }).waitFor()
  await expect.poll(() => page.title()).toBe(RAN)
  // A link in it still leads on, but a page of its own origin brings no pairing along.
  for (const [link, says] of [
    ['Notes', 'Unauthorized'],
    ['Command', 'Cannot GET'],
  ] as const) {
    await page.getByRole('link', { name: link }).click()
    await page.getByText(says).waitFor()
    await page.goBack()
    await page.getByRole('heading', { name: 'Spring plan' }).waitFor()
  }
  const beside = await opened(page.context(), () =>
    page.getByRole('link', { name: 'Beside' }).click(),
  )
  await beside.getByText('Unauthorized').waitFor()
  await beside.close()
  await page.getByRole('button', { name: 'Count' }).click()
  expect(await page.locator('#total').innerText()).toBe('12')
  // A form that would leave for the phone page's own address keeps the page, and what it holds. Last,
  // since the test's browser goes on waiting for the page such a form would lead to.
  for (const name of ['No address', 'Stop the agent']) {
    await page.getByRole('button', { name }).dispatchEvent('click')
    await page.waitForTimeout(300)
    expect(await page.locator('#total').innerText(), name).toBe('12')
  }
}

async function opened(context: BrowserContext, act: () => Promise<void>): Promise<Page> {
  const [page] = await Promise.all([context.waitForEvent('page', { timeout: 8_000 }), act()])
  await page.waitForLoadState()
  return page
}

/** A finger on the name itself, wherever the control behind it is. */
async function press(name: ReturnType<Page['locator']>): Promise<void> {
  const box = (await name.boundingBox())!
  await name.page().mouse.click(box.x + 20, box.y + box.height / 2)
}
