import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { _electron as electron } from 'playwright'

const out = resolve(process.argv[2])
const surface = process.argv[3]
const home = mkdtempSync(join(tmpdir(), 'compact-layout-'))
const data = join(home, 'data')
mkdirSync(out, { recursive: true })
mkdirSync(data)
const launch = () => electron.launch({
  args: ['.', '--brobot-hidden', '--no-sandbox', `--user-data-dir=${data}`],
  env: { ...process.env, HOME: home, XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, TZ: 'UTC' },
  timeout: 45_000,
})

const initial = await launch()
try {
  const page = await initial.firstWindow()
  await page.locator('[data-cy="rail-conversations"]').waitFor({state:'attached'})
} finally {
  await initial.close()
}
const db = new DatabaseSync(join(data, 'brobot2.sqlite'))
const now = Date.now()
const id = 'sess_layout'
const empty = 'sess_empty_layout'
const away = 'sess_away_layout'
const awayTitle = 'Bakery orders on an unavailable server'
const title = 'Bakery website – opening hours, delivery collection and the weekend menu for the shop on Market Street'
const create = db.prepare("INSERT INTO provider_session (id, provider, cwd, status, model, connection_id, created_at, updated_at) VALUES (?, 'codex', ?, 'idle', 'gpt-5.4', 'codex:sign-in', ?, ?)")
create.run(id, home, now - 500, now)
create.run(empty, home, now - 500, now - 100)
db.prepare("INSERT INTO work (id, number, owner_session_id, title, created_at) VALUES ('work_layout', 1, ?, ?, ?)").run(id, title, now)
db.prepare("INSERT INTO work (id, number, owner_session_id, title, created_at) VALUES ('work_layout_empty', 2, ?, 'New bakery notes', ?)").run(empty, now)
const rows = [
  ['user_turn', 'Can we put the opening hours above the menu?'],
  ['assistant_message', 'The home page is ready. I used the blue from the shop sign.'],
  ['user_turn', 'Please check the opening hours and the prices for the weekend too.'],
  ['assistant_message', 'I put Saturday and Sunday at the top. Bread comes out at eight and pastries at nine.'],
  ['user_turn', 'Keep a copy of the hours and put the menu photos beside it.'],
  ['assistant_message', 'The files are there now. The first item is the updated hours.'],
]
const addTurn = db.prepare(
  "INSERT INTO turn (id, session_id, ordinal, prompt, opened_at, closed_at, end_reason) VALUES (?, ?, ?, ?, ?, ?, 'completed')",
)
const addEvent = db.prepare(
  'INSERT INTO events (id, session_id, ordinal, type, payload, created_at, turn_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
)
for (let n = 0; n < rows.length; n += 2) {
  const turn = 'turn_layout_' + n
  const opened = now - (rows.length - n) * 60_000
  const closed = opened + 30_000
  addTurn.run(turn, id, n / 2, rows[n][1], opened, closed)
  addEvent.run('event_layout_' + n, id, n, 'user_turn', JSON.stringify({ type: 'user_turn', text: rows[n][1] }), opened, turn)
  addEvent.run('event_layout_' + (n + 1), id, n + 1, 'assistant_message', JSON.stringify({ type: 'assistant_message', text: rows[n + 1][1], phase: 'final' }), closed, turn)
}
if (surface === 'header') {
  create.run(away, home, now - 500, now - 200)
  db.prepare(
    "INSERT INTO work (id, number, owner_session_id, title, created_at) VALUES ('work_layout_away', 3, ?, ?, ?)",
  ).run(away, awayTitle, now)
  addEvent.run(
    'event_layout_away',
    away,
    0,
    'launched',
    JSON.stringify({ type: 'launched', onServer: { connectionId: 'fixture-unavailable', serverSessionKey: 'fictional' } }),
    now - 50_000,
    null,
  )
}
const keep = db.prepare("INSERT INTO work_resource (id, work_id, role, title, name, sha256, bytes, created_at) VALUES (?, 'work_layout', 'made', ?, ?, ?, ?, ?)")
for (const [n,name] of ['Opening hours','Menu and prices','Ordering notes','Bread photos','Pastry photos','Weekend collection','Sign lettering','Front page text','Staff checklist','Window display','Summer offers','Price notes','Opening times for holidays','Delivery rounds','Cards and receipts','Updates for the team'].entries()) {
  const source = `# ${name}\n\nNotes for the bakery team.\n`
  const hash = createHash('sha256').update(source).digest('hex')
  const filename = name.toLowerCase().replaceAll(' ', '-') + '.md'
  const folder = join(data,'resources',hash)
  mkdirSync(folder,{recursive:true})
  writeFileSync(join(folder,filename),source)
  keep.run('res_layout_'+n,name,filename,hash,Buffer.byteLength(source),now-n*30000)
}
db.close()

const app = await launch()
try {
  const page = await app.firstWindow()
  page.on('pageerror', (error) => console.error(error))
  const window = await app.browserWindow(page)
  const cy = (name) => page.locator(`[data-cy="${name}"]`).first()
  const resize = async (width) => {
    await window.evaluate((win, width) => win.setContentSize(width,840),width)
    await page.waitForFunction((width) => innerWidth === width,width)
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  }
  await cy('open-session-'+id).click()
  await cy('prompt-input').waitFor()
  await page.getByText(rows.at(-1)[1], { exact: true }).first().waitFor()
  if (surface === 'files') {
    await cy('main-tab-files').click()
    await cy('library-file').waitFor()
  }
  const focus = surface === 'files' ? cy('files-search') : cy('prompt-input')
  await resize(1600)
  const value = surface === 'files' ? 'opening hours' : 'Please check the opening hours for Saturday.'
  await focus.fill(value)
  await focus.evaluate((field) => field.setSelectionRange(2,7))
  for (const width of [1320,860,799,1600]) {
    await resize(width)
    const held = await focus.evaluate((el) => [el.value,el.selectionStart,el.selectionEnd,el === document.activeElement])
    assert.deepEqual(held,[value,2,7,true])
  }
  await focus.fill('')
  const dimensions = []
  const drawer = cy('toggle-session-panel')
  const select = async (sid, name) => {
    await cy('open-session-'+sid).click()
    await page.getByRole('heading', { name, exact: false }).first().waitFor()
  }
  const setDrawer = async (open) => {
    if (await drawer.getAttribute('aria-pressed') !== String(open)) await drawer.click()
  }
  const sizeDrawer = async (width) => {
    const divider = cy('drawer-divider')
    if (!await divider.isVisible()) return
    const desired = width === 1600 ? 544 : width === 1320 ? 440 : 394
    const current = Number(await divider.getAttribute('aria-valuenow'))
    const bounds = await divider.boundingBox()
    if (!bounds || current === desired) return
    const x = bounds.x + bounds.width / 2
    const y = bounds.y + bounds.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + current - desired, y, { steps: 4 })
    await page.mouse.up()
  }
  const setSurface = async () => {
    if (surface === 'files' && await cy('main-tab-files').getAttribute('aria-selected') !== 'true')
      await cy('main-tab-files').click()
  }
  for (const [theme,variant] of [['crew-night','dark'],['defined','light']]) {
    const result = await page.evaluate((theme) => window.api.themes.set(theme),theme)
    assert.equal(result.outcome, 'ok', JSON.stringify(result))
    await page.evaluate(() => document.fonts.ready)
    for (const width of [1600,1320,860]) {
      await resize(width)
      await setDrawer(width >= 1320)
      if (width >= 1320) await sizeDrawer(width)
      await page.screenshot({path:join(out,`${surface}-${variant}-${width}.png`),animations:'disabled'})
      dimensions.push(await page.evaluate(({width,variant}) => {
        const rect = (sel) => {
          const r = document.querySelector(sel)?.getBoundingClientRect()
          return r && {x:r.x,y:r.y,w:r.width,h:r.height}
        }
        return {width,variant,field:rect('[data-cy="prompt-input"]'),composer:rect('[data-cy="composer-band"]'),header:rect('[data-cy="session-header"]'),search:rect('.search'),files:rect('.files-library'),drawer:rect('.session-drawer')}
      },{width,variant}))
      writeFileSync(join(out,'geometry.json'),JSON.stringify(dimensions,null,2))
      if (surface === 'composer') {
        const lines = Array.from({ length: 12 }, (_, index) => `Draft line ${index + 1}: Notes for the weekend.`).join('\n')
        await focus.fill(lines)
        await focus.evaluate((field) => {
          field.setSelectionRange(0, 0)
          field.scrollTop = 0
        })
        await page.screenshot({ path: join(out, `composer-${variant}-${width}-long.png`), animations: 'disabled' })
        await focus.fill('')
      }
      if (surface === 'header' && width === 860) {
        await cy('conversation-title-rename').click()
        await cy('conversation-title-input').waitFor()
        await page.screenshot({ path: join(out, `header-${variant}-${width}-rename.png`), animations: 'disabled' })
        await cy('conversation-title-input').press('Escape')
      }
      await setDrawer(false)
      await select(empty, 'New bakery notes')
      await setSurface()
      if (surface === 'files') {
        await cy('files-scope-conversation').click()
        await cy('files-empty').waitFor()
      }
      await page.screenshot({path:join(out,`${surface}-${variant}-${width}-empty.png`),animations:'disabled'})
      if (surface === 'header' && width === 860) {
        await setDrawer(true)
        await sizeDrawer(width)
        await page.screenshot({ path: join(out, `header-${variant}-${width}-panel-open.png`), animations: 'disabled' })
        const headerBox = await cy('session-header').boundingBox()
        const panelBox = await page.locator('.session-drawer').boundingBox()
        writeFileSync(join(out, `header-${variant}-${width}-panel-open.json`), JSON.stringify({ headerBox, panelBox }))
        await setDrawer(false)
        await select(away, awayTitle)
        await page.getByRole('button', { name: 'Check again', exact: true }).waitFor()
        await page.screenshot({ path: join(out, `header-${variant}-${width}-disconnected.png`), animations: 'disabled' })
      }
      await select(id, title)
      await setSurface()
      if (surface === 'files') {
        await cy('files-scope-workspace').click()
        await cy('library-file').waitFor()
      }
    }
  }
  writeFileSync(join(out,'geometry.json'),JSON.stringify(dimensions,null,2))
  console.log('Draft or search value, focus and selection survived 1600 → 1320 → 860 → 799 → 1600.')
} catch (error) {
  const page = await app.firstWindow()
  await page.screenshot({path:join(out,'failure.png')}).catch(() => {})
  throw error
} finally {
  await app.close()
}
