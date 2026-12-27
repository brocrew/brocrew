import { _electron as electron } from 'playwright'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const home = mkdtempSync('/tmp/panel-')
const data = join(home,'desktop')
const out = resolve('panel-walk')
mkdirSync(out,{recursive:true})
const launch = async () => {
  const app = await electron.launch({
    args: ['.', '--brobot-hidden', '--user-data-dir='+data, '--no-sandbox'],
    env: { HOME:home, PATH:process.env.PATH, DISPLAY:process.env.DISPLAY, TMPDIR:home, XDG_CONFIG_HOME:home, XDG_CACHE_HOME:home, XDG_DATA_HOME:home },
    timeout: 60000,
  })
  return app
}
const q = id => '[data-cy="'+id+'"]'
const first = await launch()
try {
  const page=await first.firstWindow()
  await page.locator(q('side-rail')).waitFor({state:'attached',timeout:30000})
  assert.equal(await first.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.isVisible())),false)
} finally { await first.close() }

const db=new DatabaseSync(join(data,'brobot2.sqlite'), { open:true })
const session='sess_bakery'
const now=Date.now()
const file='menu.md'
const text='# Weekend menu\n\nSaturday and Sunday, 8 am to 2 pm.\n\n## Bread\n\n- Country sourdough\n- Olive focaccia\n- Seeded rye'
const sha=createHash('sha256').update(text).digest('hex')
const resource='res_1234567890abcdef1234567890abcdef'
const path=join(data,'resources',sha)
mkdirSync(path,{recursive:true})
writeFileSync(join(path,file),text)
try {
  db.prepare("INSERT INTO provider_session(id, provider, profile_id, external_ref, cwd, status, approval_mode, created_at, updated_at) VALUES (?, 'codex', 'default', ?, ?, 'idle', 'ask', ?, ?)").run(session,JSON.stringify({provider:'codex',sessionId:'00000000-0000-4000-8000-000000000001',cwd:home,rotation:0}),home,now-10000,now)
  db.prepare("INSERT INTO work(id,parent_id,number,owner_session_id,given_by_session_id,title,brief,created_at) VALUES ('work_bakery',NULL,1,?,NULL,'Bakery website','Check the weekend menu.',?)").run(session,now-2000)
  db.prepare("INSERT INTO work_resource(id,work_id,role,title,name,sha256,bytes,added_by_session_id,created_at) VALUES (?,'work_bakery','made','Weekend menu',?,?,?,?,?)").run(resource,file,sha,Buffer.byteLength(text),session,now)
} finally { db.close() }

const app=await launch()
const results=[]
try {
  const page=await app.firstWindow()
  page.setDefaultTimeout(15000)
  const item=id=>page.locator(q(id)).first()
  const win=await app.browserWindow(page)
  const size=async width=>{
    await win.evaluate((w,width)=>{w.setContentSize(width,840);if(w.isVisible()) throw Error('Window shown')},width)
    await page.waitForFunction(width=>innerWidth===width,width)
    await page.waitForTimeout(350)
  }
  await size(1320)
  await item('open-session-'+session).click()
  await item('conversation-pane').waitFor()
  if (!(await item('session-drawer').isVisible())) await item('toggle-session-panel').click()
  await item('drawer-tab-changes').click()
  await item('card-file').waitFor()
  const input=item('prompt-input')
  await input.fill('Keep this draft.')
  for(const theme of ['crew-night','brocrew']){
    await page.evaluate(theme=>window.api.themes.set(theme),theme)
    await page.waitForFunction(theme=>document.documentElement.getAttribute('data-theme')===theme,theme)
    for(const width of [1600,1320,860]){
      await size(width)
      const box=async id=>await item(id).boundingBox()
      const before=await box('reading-surface')
      const grip=await box('drawer-divider')
      const original=await box('session-drawer')
      const x=grip.x+grip.width/2,y=grip.y+grip.height/2
      await page.mouse.move(x,y)
      await page.mouse.down()
      await page.mouse.move(x+(original.width>425 ? 58 : -58),y,{steps:12})
      await page.mouse.up()
      const resized=await box('session-drawer')
      assert.ok(Math.abs(original.width-resized.width)>35)
      await item('card-file').focus()
      await item('card-file').press('Enter')
      await item('doc-rendered').waitFor()
      assert.equal(await item('overlay-host').count(),0)
      assert.ok((await item('doc-rendered').innerText()).includes('Weekend menu'))
      await page.screenshot({path:join(out,theme+width+'.png')})
      await item('doc-view-raw').click()
      assert.equal(await item('doc-raw').textContent(),text)
      await page.keyboard.press('Escape')
      await item('panel-preview').waitFor({state:'detached'})
      assert.equal(await input.inputValue(),'Keep this draft.')
      assert.equal(await item('card-file').evaluate(node=>node===document.activeElement),true)
      const after=await box('reading-surface')
      assert.equal(before.height,after.height)
      results.push({width,theme,original:original.width,resized:resized.width,height:after.height})
    }
  }
} catch (error) {
  const page=app.windows()[0]
  if(page) await page.screenshot({path:join(out,'stopped.png')}).catch(()=>{})
  throw error
} finally {
  writeFileSync(join(out,'results.json'),JSON.stringify(results))
  await app.close()
}
