// Shows one packaged Chrome plugin working in a real Google Chrome, on a machine that is thrown away.
// The packaged plugin runs under the app's own guardian and plugin Node (this script stands in for the
// app's host code that sets them up), with fresh folders, a new
// made-up profile and two made-up pages served from this machine. It uses the real account's Keychain,
// so run it only on a disposable machine.
//
//   <plugin node> run.mjs --archive <chrome-<os>-<cpu>.tar.gz> --sha256 <hex> --version <x.y.z>
//       --app <BroCrew checkout> --out <new evidence folder>
//
// --chrome <path> exists to rehearse this script away from a Mac; such a run is marked REHEARSAL and
// says nothing about a release.
import { fork, execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'

const { values: opts } = parseArgs({
  options: {
    archive: { type: 'string' },
    sha256: { type: 'string' },
    version: { type: 'string' },
    app: { type: 'string' },
    out: { type: 'string' },
    chrome: { type: 'string' },
    // A file of more cases. It may export pages(req, res, html), which answers true for a made-up
    // page of its own, and cases(kit), which runs lifecycle cases with this script's helpers.
    cases: { type: 'string', multiple: true },
    // Runs the basic steps and the cases of those files, without the built-in lifecycle cases.
    'only-cases': { type: 'boolean' },
  },
})
for (const name of ['archive', 'sha256', 'version', 'app', 'out'])
  if (!opts[name]) throw new Error(`--${name} is required`)
if (process.env.GITHUB_ACTIONS !== 'true' && !opts.chrome)
  throw new Error('this starts the real Google Chrome: run it only on a disposable hosted machine')
const rehearsal = Boolean(opts.chrome)
const systemChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const expectedChrome = opts.chrome ?? systemChrome

mkdirSync(opts.out, { recursive: true })
const evidence = realpathSync(opts.out)
// Short and resolved: Chrome's socket paths are short-limited, and /tmp is a link on a Mac.
const root = realpathSync(mkdtempSync('/tmp/rc-'))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const need = (condition, message) => {
  if (!condition) throw new Error(message)
}
const until = async (what, ms, check) => {
  const end = Date.now() + ms
  for (;;) {
    const found = await check()
    if (found) return found
    if (Date.now() > end) throw new Error(`${what} did not happen within ${ms / 1000} s`)
    await sleep(200)
  }
}
const processes = () =>
  execFileSync('/bin/ps', ['-axww', '-o', 'pid=,pgid=,stat=,command='], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .split('\n')
    .flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line)
      return m && !m[3].startsWith('Z') ? [{ pid: +m[1], pgid: +m[2], command: m[4] }] : []
    })

const extras = await Promise.all((opts.cases ?? []).map((f) => import(pathToFileURL(path.resolve(f)))))

// ---- made-up pages, served from this machine only ----
const download = randomBytes(256 * 1024)
const requests = []
/** The pages now open in Chrome, by the connection each one holds for as long as it exists. */
const openPages = new Map()
const holdOpen = (name) => `<script>new EventSource('/open/${name}')</script>`
const pagesOpen = () =>
  [...openPages].filter(([, n]) => n > 0).map(([name]) => name).sort().join(', ')
const pages = createServer((req, res) => {
  if (req.url.startsWith('/open/')) {
    const name = req.url.slice('/open/'.length)
    openPages.set(name, (openPages.get(name) ?? 0) + 1)
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    res.write(': open\n\n')
    res.on('close', () => openPages.set(name, openPages.get(name) - 1))
    return
  }
  requests.push({ method: req.method, url: req.url, agent: req.headers['user-agent'] ?? '' })
  const html = (title, body) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`)
  }
  if (req.url === '/')
    html(
      'Release check page',
      `<h1>Made-up page</h1><button id="b">Press me</button><p id="s">Not pressed yet</p>
<p><a href="/file">Download the made-up file</a></p>
<script>b.onclick=async()=>{await fetch('/pressed',{method:'POST'});s.textContent='The button was pressed'}</script>
${holdOpen('first')}`,
    )
  else if (agentPage(req, res, html)) return
  else if (extras.some((extra) => extra.pages?.(req, res, html))) return
  else if (req.url === '/second') html('Release check second page', '<h1>Second made-up page</h1>' + holdOpen('second'))
  else if (req.url === '/pressed') res.writeHead(204).end()
  else if (req.url === '/file') {
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-disposition': 'attachment; filename="release-check.bin"',
      'content-length': download.length,
    })
    res.end(download)
  } else res.writeHead(404).end()
})
await new Promise((resolve) => pages.listen(0, '127.0.0.1', resolve))
const site = `http://127.0.0.1:${pages.address().port}`
// The same server under another site name, so Chrome gives these pages their own renderer process.
const otherSite = `http://localhost:${pages.address().port}`

// Pages for the lifecycle cases: one per made-up agent, one that keeps data, and some that stick.
const agentFiles = new Map()
function agentPage(req, res, html) {
  const url = new URL(req.url, 'http://made-up')
  const agent = /^\/agent\/([a-z0-9-]+)(\/file|\/pressed)?$/.exec(url.pathname)
  if (agent) {
    const [, name, part] = agent
    if (part === '/pressed') res.writeHead(204).end()
    else if (part === '/file') {
      if (!agentFiles.has(name)) agentFiles.set(name, randomBytes(64 * 1024))
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="${name}.bin"`,
      })
      res.end(agentFiles.get(name))
    } else
      html(
        `Agent page ${name}`,
        `<h1>Made-up page for ${name}</h1><button id="b">Press me</button><p id="s">Waiting for ${name}</p>
<p><a href="/agent/${name}/file">Download the made-up file</a></p>
<script>b.onclick=async()=>{await fetch('/agent/${name}/pressed',{method:'POST'});s.textContent='Pressed by ${name}'}</script>`,
      )
  } else if (url.pathname === '/keep')
    // Keeps a value the way a signed-in site would: a lasting cookie and local storage.
    html(
      'Keeping page',
      `<p id="s"></p><script>const q=new URLSearchParams(location.search),v=q.get('set'),k=q.get('key')??'kept'
if(v){localStorage.setItem(k,v);document.cookie=k+'='+v+';max-age=86400;path=/'}
const read=(n)=>'storage '+localStorage.getItem(n)+' cookie '+(new RegExp('(?:^|; )'+n+'=([^;]+)').exec(document.cookie)?.[1]??null)
s.textContent=read(k)</script>`,
    )
  else if (url.pathname === '/never') return true
  else if (url.pathname === '/spinning') res.writeHead(204).end()
  else if (url.pathname === '/stalled-file') {
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-disposition': 'attachment; filename="stalled.bin"',
      'content-length': 1024 * 1024,
    })
    res.write(randomBytes(64 * 1024))
  } else if (url.pathname === '/stalled')
    html('Stalled download page', '<a href="/stalled-file">Download the stalled file</a>')
  else if (url.pathname === '/busy')
    html('Busy page', '<h1>Busy page</h1><button onclick="navigator.sendBeacon(\'/spinning\');setTimeout(()=>{for(;;){}},100)">Spin</button>')
  else if (url.pathname === '/dialog')
    html('Dialog page', '<h1>Dialog page</h1><button onclick="alert(\'A made-up question\')">Ask</button>')
  else return false
  return true
}

// ---- steps ----
const results = []
const passed = new Set()
let group = 'basic'
async function step(id, title, needs, fn) {
  const missing = needs.filter((one) => !passed.has(one))
  const started = Date.now()
  let status = 'NOT RUN'
  let detail = `needs: ${missing.join(', ')}`
  if (!missing.length)
    try {
      detail = await fn()
      status = 'PASS'
      passed.add(id)
    } catch (error) {
      status = 'FAIL'
      detail = error instanceof Error ? error.message : String(error)
    }
  const result = { group, id, title, status, detail, ms: Date.now() - started }
  results.push(result)
  const line = `${status}  ${title} — ${detail} (${result.ms} ms)`
  console.log(line.replace(/\s*\n\s*/g, ' '))
  // Annotations stay readable on a public repository without signing in.
  if (process.env.GITHUB_ACTIONS === 'true')
    console.log(
      `::${status === 'PASS' ? 'notice' : 'error'} title=${results.length}. ${id} ${status}::` +
        line.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A'),
    )
}

let manifest
let packageDir
let dataRoot
let main
let setup
let tabId
let secondTabId
let profileDir
let browserPid
const instances = []
const profile = 'release-check'
let profileName = profile

/** Every process of this run: in a plugin's server group, or naming the run's folders. */
const runProcesses = (instance, extra = []) =>
  processes().filter(
    (p) => p.pgid === instance.serverGroup || extra.includes(p.pid) || p.command.includes(root),
  )

/** Starts the packaged plugin as the app does. The data folders stay the same from start to start. */
async function startPlugin() {
  dataRoot ??= {
    host: path.join(root, 'host'),
    home: path.join(root, 'host', 'data', 'chrome'),
    shared: path.join(root, 'appData', '@brobot2', 'shared', 'chrome'),
    owner: randomUUID(),
  }
  const { host, home, shared, owner } = dataRoot
  const runId = randomUUID()
  const runDir = path.join(host, 'runs', runId)
  for (const dir of [home, shared, runDir, ...['downloads', 'files', 'tmp'].map((d) => path.join(home, d))])
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tokens = {
    mcpToken: randomBytes(32).toString('hex'),
    adminToken: randomBytes(32).toString('hex'),
  }
  writeFileSync(path.join(runDir, 'auth.json'), JSON.stringify(tokens), { mode: 0o600 })
  writeFileSync(
    path.join(runDir, 'launch.json'),
    JSON.stringify({
      entry: path.join(packageDir, manifest.server.entry),
      home,
      runId,
      pluginId: 'chrome',
      releaseDigest: opts.sha256,
    }),
    { mode: 0o600 },
  )
  const inherited = Object.fromEntries(
    ['USER', 'LOGNAME', 'SHELL', 'LANG', '__CF_USER_TEXT_ENCODING', 'DISPLAY', 'XAUTHORITY']
      .filter((name) => process.env[name] !== undefined)
      .map((name) => [name, process.env[name]]),
  )
  const env = {
    ...inherited,
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    XDG_CONFIG_HOME: home,
    HOME: home,
    TMPDIR: path.join(home, 'tmp'),
    TMP: path.join(home, 'tmp'),
    TEMP: path.join(home, 'tmp'),
    BROCREW_PLUGIN_RUN_ID: runId,
    BROCREW_CHROME_SHARED: shared,
    BROCREW_PLUGIN_OWNER_ID: owner,
    BROCREW_PLUGIN_OWNER_LABEL: 'the default workspaces',
    BROCREW_CHROME_DATA: home,
    BROCREW_CHROME_AUTH: path.join(runDir, 'auth.json'),
    BROCREW_CHROME_PORT: '0',
    ...(opts.chrome ? { BROCREW_CHROME_EXECUTABLE: opts.chrome } : {}),
  }
  const resources = path.resolve(opts.app, 'apps/desktop/resources/plugin-host')
  const guardian = fork(path.join(resources, 'guardian.mjs'), [path.join(runDir, 'launch.json')], {
    execPath: process.execPath,
    execArgv: [],
    cwd: home,
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    env,
  })
  const instance = { guardian, runDir, runId, tokens, said: [], number: instances.length + 1 }
  instances.push(instance)
  let guardianError = ''
  guardian.stderr.on('data', (chunk) => (guardianError = (guardianError + chunk).slice(-8000)))
  instance.exited = new Promise((resolve) => guardian.once('exit', resolve))
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no listening message within 30 s')), 30_000)
    guardian.on('message', (m) => {
      instance.said.push(m)
      if (m.type === 'group') {
        instance.serverGroup = m.pid
        guardian.send({ ...m, type: 'admit' })
      } else if (m.type === 'listening') {
        clearTimeout(timer)
        instance.serverPid = m.serverPid
        resolve(m.port)
      } else if (m.type === 'server-closed') {
        clearTimeout(timer)
        reject(new Error(`the plugin exited (${m.exitCode ?? m.signal}): ${m.stderr}`))
      }
    })
    guardian.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`the guardian exited ${code}: ${guardianError}`))
    })
  })
  instance.origin = `http://127.0.0.1:${port}`
  const health = await fetch(instance.origin + '/healthz', {
    headers: { authorization: `Bearer ${tokens.adminToken}` },
    signal: AbortSignal.timeout(15_000),
  }).then((r) => r.json())
  need(health.ok === true && health.version === opts.version, `health: ${JSON.stringify(health)}`)
  return instance
}

/** Waits until nothing of this run is left, and names what is. */
async function nothingLeft(instance, extra = [], ms = 15_000) {
  let left = []
  await until('every process of this run ending', ms, () => {
    left = runProcesses(instance, extra)
    return left.length === 0
  }).catch((error) => {
    throw new Error(
      `${error.message}: ${left.map((p) => `${p.pid} ${p.command.slice(0, 160)}`).join(' | ')}`,
    )
  })
}

/** Stops the plugin the way the app does, and proves that nothing of it is left. */
async function stopPlugin(instance, extra = []) {
  instance.guardian.send({
    channel: 'brocrew-plugin-node:v1',
    runId: instance.runId,
    type: 'stop',
  })
  const exitCode = await Promise.race([
    instance.exited,
    sleep(20_000).then(() => 'still running'),
  ])
  const stopped = instance.said.find((m) => m.type === 'stopped')
  need(exitCode === 0 && stopped?.exited === true, `guardian ${exitCode}, ${JSON.stringify(stopped)}`)
  await nothingLeft(instance, extra)
}

/** One agent: its own MCP session with the plugin. */
async function connectAgent(instance) {
  let session
  let id = 0
  async function rpc(method, params, notification = false, giveUp) {
    const mine = notification ? undefined : ++id
    const response = await fetch(instance.origin + manifest.server.mcpPath, {
      method: 'POST',
      signal: AbortSignal.any([AbortSignal.timeout(90_000), ...(giveUp ? [giveUp] : [])]),
      headers: {
        authorization: `Bearer ${instance.tokens.mcpToken}`,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        ...(session ? { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        ...(notification ? {} : { id: mine }),
        method,
        params,
      }),
    })
    session ??= response.headers.get('mcp-session-id') ?? undefined
    const text = await response.text()
    need(response.ok, `${method} answered HTTP ${response.status}: ${text.slice(0, 200)}`)
    if (notification) return
    const messages = (response.headers.get('content-type') ?? '').includes('text/event-stream')
      ? text
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : [JSON.parse(text)]
    const answer = messages.find((m) => m.id === mine)
    need(answer, `${method} got no answer`)
    need(!answer.error, `${method}: ${answer.error?.message}`)
    return answer.result
  }
  const hello = await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'chrome-release-check', version: '1' },
  })
  need(hello.serverInfo.version === opts.version, `MCP version ${hello.serverInfo.version}`)
  await rpc('notifications/initialized', {}, true)
  async function tool(name, args, giveUp) {
    const result = await rpc('tools/call', { name, arguments: args }, false, giveUp)
    const text = result.content.find((c) => c.type === 'text')?.text ?? ''
    // The plugin answers some of its own errors (an unknown tab, a busy tab) without the error flag.
    need(!result.isError && !text.startsWith('Error: '), `${name} failed: ${text}`)
    return { text, content: result.content }
  }
  return { rpc, tool, json: async (name, args) => JSON.parse((await tool(name, args)).text) }
}
/** Creates a lasting profile and returns what the plugin said about it. */
async function createProfile(instance, agent, args) {
  const made = await agent.json('create_browser_profile', args)
  // A Mac with the default shared profiles creates them switched on. A rehearsal elsewhere does what
  // the person does in Settings.
  if (rehearsal && made.enabled !== true) {
    const answer = await fetch(`${instance.origin}/v1/profiles/${made.name}/flags`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${instance.tokens.adminToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ enabled: true }),
      signal: AbortSignal.timeout(15_000),
    })
    need(answer.ok, `switching the profile on answered HTTP ${answer.status}`)
    made.enabled = true
  }
  return made
}
const tool = (name, args) => setup.tool(name, args)
const toolJson = (name, args) => setup.json(name, args)
const refOf = (snapshot, label) => {
  const line = snapshot.split('\n').find((l) => l.includes(`"${label}"`) && l.includes('[ref='))
  need(line, `the snapshot has no element "${label}"`)
  return /\[ref=([A-Za-z0-9]+)\]/.exec(line)[1]
}

await step('package', 'The candidate archive is the expected one', [], async () => {
  const bytes = readFileSync(opts.archive)
  const found = sha256(bytes)
  need(found === opts.sha256, `SHA-256 is ${found}, expected ${opts.sha256}`)
  const unpacked = path.join(root, 'unpacked')
  mkdirSync(unpacked, { mode: 0o700 })
  execFileSync('/usr/bin/tar', ['-xzf', path.resolve(opts.archive), '-C', unpacked])
  const find = (dir) =>
    existsSync(path.join(dir, 'server.mjs'))
      ? dir
      : readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isDirectory() && e.name !== 'node_modules')
          .map((e) => find(path.join(dir, e.name)))
          .find(Boolean)
  packageDir = find(unpacked)
  if (!packageDir) {
    const tar = readdirSync(unpacked).find((name) => name.endsWith('.tar'))
    need(tar, 'the archive holds neither server.mjs nor a package tar')
    execFileSync('/usr/bin/tar', ['-xf', path.join(unpacked, tar), '-C', unpacked])
    packageDir = find(unpacked)
  }
  need(packageDir, 'the archive holds no server.mjs')
  const manifestFile = ['manifest.json', 'brocrew-plugin.json', 'plugin.json']
    .map((name) => path.join(packageDir, name))
    .find(existsSync)
  need(manifestFile, `no manifest beside server.mjs: ${readdirSync(packageDir).join(', ')}`)
  manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  need(manifest.version === opts.version, `the manifest says version ${manifest.version}`)
  return `${path.basename(opts.archive)}, ${bytes.length} bytes, SHA-256 ${found}, version ${manifest.version}`
})

await step('start', "The packaged plugin starts through the app's guardian", ['package'], async () => {
  main = await startPlugin()
  setup = await connectAgent(main)
  const { tools } = await setup.rpc('tools/list', {})
  return `Node ${process.version}, health and MCP answer ${opts.version}, ${tools.length} tools; the launch settings are rebuilt by this script, the app's own host code is not run`
})

await step('profile', 'A new made-up Chrome profile is created', ['start'], async () => {
  const made = await createProfile(main, setup, {
    name: profile,
    description: 'Made-up profile for a release check',
  })
  need(made.enabled === true, `the profile is not enabled: ${JSON.stringify(made)}`)
  profileName = made.name
  const listed = await toolJson('list_browser_profiles', {})
  need(
    listed.length === 1 && listed[0].name === profileName && listed[0].open === false,
    `profiles: ${JSON.stringify(listed)}`,
  )
  return `"${profileName}", the only profile, enabled, extensions ${listed[0].allowExtensions ? 'on' : 'off'}`
})

await step('open', 'open_tab opens a page in the real Google Chrome', ['profile'], async () => {
  const opened = await toolJson('open_tab', { profile: profileName, url: `${site}/` })
  tabId = opened.tabId
  await tool('wait_for', { tabId, text: 'Not pressed yet', timeoutMs: 30_000 })
  const asked = requests.find((r) => r.url === '/')
  need(asked, 'the local server never received the page request')
  const agent = /(?:Headless)?Chrom(?:e|ium)\/[\d.]+/.exec(asked.agent)?.[0]
  need(agent?.startsWith('Chrome/'), `the request came from "${asked.agent}"`)
  const browsers = processes().filter(
    (p) => p.command.includes(`--user-data-dir=${root}/`) && !p.command.includes('--type='),
  )
  need(browsers.length === 1, `${browsers.length} browser processes use the throwaway folders`)
  const [browser] = browsers
  need(
    opts.chrome || browser.command.startsWith(`${expectedChrome} `),
    `the browser is ${browser.command.slice(0, 120)}`,
  )
  browserPid = browser.pid
  profileDir = /--user-data-dir=(.*?)(?= --|$)/.exec(browser.command)[1]
  writeFileSync(path.join(evidence, 'chrome-command.txt'), browser.command + '\n')
  const version = existsSync('/usr/libexec/PlistBuddy')
    ? execFileSync(
        '/usr/libexec/PlistBuddy',
        ['-c', 'Print :CFBundleShortVersionString', path.resolve(expectedChrome, '../../Info.plist')],
        { encoding: 'utf8' },
      ).trim()
    : execFileSync(expectedChrome, ['--version'], { encoding: 'utf8' }).trim()
  return `${tabId}; ${expectedChrome} ${version}, pid ${browserPid}, profile folder ${profileDir}`
})

await step('list', 'list_tabs shows both open tabs', ['open'], async () => {
  secondTabId = (await toolJson('open_tab', { profile: profileName, url: `${site}/second` })).tabId
  await tool('wait_for', { tabId: secondTabId, text: 'Second made-up page', timeoutMs: 30_000 })
  const tabs = await until('both titles in list_tabs', 10_000, async () => {
    const found = await toolJson('list_tabs', { profile: profileName })
    return found.every((t) => t.title) && found
  })
  const seen = tabs.map((t) => `${t.tabId} "${t.title}" ${t.url}`).sort()
  const wanted = [
    `${tabId} "Release check page" ${site}/`,
    `${secondTabId} "Release check second page" ${site}/second`,
  ].sort()
  need(JSON.stringify(seen) === JSON.stringify(wanted), `list_tabs: ${seen.join(' | ')}`)
  return seen.join(' | ')
})

await step('click', 'click presses a button on the page', ['open'], async () => {
  const snapshot = (await tool('snapshot', { tabId })).text
  need(!requests.some((r) => r.url === '/pressed'), 'the button was pressed before the click')
  await tool('click', { tabId, ref: refOf(snapshot, 'Press me') })
  await tool('wait_for', { tabId, text: 'The button was pressed', timeoutMs: 15_000 })
  const count = requests.filter((r) => r.url === '/pressed' && r.method === 'POST').length
  need(count === 1, `the local server received ${count} presses`)
  return 'the page changed, and the local server received one press'
})

await step('download', 'download saves a file, byte for byte', ['open'], async () => {
  const snapshot = (await tool('snapshot', { tabId })).text
  const saved = await toolJson('download', {
    tabId,
    ref: refOf(snapshot, 'Download the made-up file'),
    timeoutMs: 30_000,
  })
  need(saved.path?.startsWith(`${root}/`), `saved outside the throwaway folders: ${saved.path}`)
  const bytes = readFileSync(saved.path)
  need(sha256(bytes) === sha256(download), `the saved file differs (${bytes.length} bytes)`)
  need(path.basename(saved.path).startsWith('release-check'), `saved as ${path.basename(saved.path)}`)
  return `${saved.path}, ${bytes.length} bytes, SHA-256 ${sha256(bytes)} as served`
})

if (passed.has('open'))
  try {
    const shot = (await tool('screenshot', { tabId, scope: 'viewport' })).content.find(
      (c) => c.type === 'image',
    )
    writeFileSync(path.join(evidence, 'page.png'), Buffer.from(shot.data, 'base64'))
  } catch (error) {
    console.log(`(no screenshot: ${error.message})`)
  }

await step('close-tab', 'close_tab closes each page in Chrome', ['list'], async () => {
  need(pagesOpen() === 'first, second', `pages open in Chrome before closing: ${pagesOpen()}`)
  await tool('close_tab', { tabId: secondTabId })
  await until('Chrome closing the second page alone', 10_000, () => pagesOpen() === 'first')
  const left = await toolJson('list_tabs', { profile: profileName })
  need(left.length === 1 && left[0].tabId === tabId, `still listed: ${JSON.stringify(left)}`)
  // The page that is left must still work, not merely still be listed.
  const title = (await tool('evaluate', { tabId, expression: 'document.title' })).text
  need(title.includes('Release check page'), `the page that is left answers ${title}`)
  await tool('close_tab', { tabId })
  await until('Chrome closing the first page', 10_000, () => pagesOpen() === '')
  const none = await toolJson('list_tabs', { profile: profileName })
  need(none.length === 0, `still listed: ${JSON.stringify(none)}`)
  return 'each page ended in Chrome, the other one still answered, and list_tabs shows none'
})

await step('stop', 'Stopping the plugin closes it and Chrome', ['start'], async () => {
  await stopPlugin(main, browserPid ? [browserPid] : [])
  return "the app's guardian reports a full exit; no process of this run is left"
})

await step('clean-exit', 'Chrome did not record a crash', ['open', 'stop'], async () => {
  // Chrome writes "Crashed" when a session starts and replaces it when it ends in order: "Normal",
  // or "SessionEnded" when it is ended from outside, as the app's stop does by signalling the plugin's
  // whole process group. Only "Crashed" makes the next start offer to restore after a crash.
  const file = path.join(profileDir, 'Default', 'Preferences')
  const exitType = JSON.parse(readFileSync(file, 'utf8')).profile?.exit_type
  need(
    exitType === 'Normal' || exitType === 'SessionEnded',
    `the profile's exit_type is ${JSON.stringify(exitType)}`,
  )
  return `the profile's exit_type is "${exitType}"`
})

// ---- lifecycle cases: each one on a fresh start of the plugin, in a profile of its own ----
group = 'lifecycle'
/** How long any one call of an agent that isn't stuck may take. */
const CALL_MS = 15_000
const STUCK_MS = 45_000

const within = (ms, what, promise) => {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer to ${what} within ${ms / 1000} s`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}
let recentWrite
/** Longer than the 30 s Chrome may wait before it writes cookies to disk. */
const SETTLE_MS = 35_000
async function stored(agent, inProfile, key) {
  const id = await openAndSee(agent, inProfile, `${site}/keep?key=${key}`, 'storage')
  const text = (
    await within(CALL_MS, 'snapshot', agent.tool('snapshot', { tabId: id, mode: 'text' }))
  ).text
  return brief(text.split('\n\n').pop())
}
/** A call that is expected to stay pending: whether it has ended, how and after how long. */
function track(promise) {
  const started = Date.now()
  const call = { ended: false }
  call.done = promise
    .then(
      (r) => ({ ok: true, text: r.text }),
      (e) => ({ ok: false, text: e.message }),
    )
    .then((outcome) => {
      Object.assign(call, { ended: true, ms: Date.now() - started, ...outcome })
      return outcome
    })
  return call
}
const brief = (text) => String(text).replace(/\s+/g, ' ').slice(0, 220)
const browsers = () =>
  processes().filter(
    (p) => p.command.includes(`--user-data-dir=${root}/`) && !p.command.includes('--type='),
  )
const folderOf = (browser) => /--user-data-dir=(.*?)(?= --|$)/.exec(browser.command)[1]
const exitTypeIn = (dir) => {
  try {
    return JSON.parse(readFileSync(path.join(dir, 'Default', 'Preferences'), 'utf8')).profile
      ?.exit_type
  } catch (error) {
    return `unreadable (${error.code ?? error.message})`
  }
}
async function newProfile(plugin, agent, name) {
  const made = await within(CALL_MS, 'create_browser_profile', createProfile(plugin, agent, { name }))
  need(made.enabled === true, `profile ${name} is not enabled`)
  return made.name
}
async function openAndSee(agent, inProfile, url, text) {
  const { tabId: id } = JSON.parse(
    (await within(CALL_MS, 'open_tab', agent.tool('open_tab', { profile: inProfile, url }))).text,
  )
  await within(
    CALL_MS + 5000,
    `wait_for "${text}"`,
    agent.tool('wait_for', { tabId: id, text, timeoutMs: CALL_MS }),
  )
  return id
}
/** One agent's whole job: open, read, click, download, list and close, each call on the clock. */
async function agentJob(agent, inProfile, who) {
  const times = []
  const call = async (name, args) => {
    const started = Date.now()
    try {
      return await within(CALL_MS, name, agent.tool(name, args))
    } catch (error) {
      throw new Error(`${who}: ${name} after ${Date.now() - started} ms: ${brief(error.message)}`)
    } finally {
      times.push([name, Date.now() - started])
    }
  }
  const id = JSON.parse(
    (await call('open_tab', { profile: inProfile, url: `${site}/agent/${who}` })).text,
  ).tabId
  await call('wait_for', { tabId: id, text: `Waiting for ${who}`, timeoutMs: CALL_MS })
  await call('click', {
    tabId: id,
    ref: refOf((await call('snapshot', { tabId: id })).text, 'Press me'),
  })
  await call('wait_for', { tabId: id, text: `Pressed by ${who}`, timeoutMs: CALL_MS })
  const saved = JSON.parse(
    (
      await call('download', {
        tabId: id,
        ref: refOf((await call('snapshot', { tabId: id })).text, 'Download the made-up file'),
      })
    ).text,
  )
  need(
    sha256(readFileSync(saved.path)) === sha256(agentFiles.get(who)),
    `${who}: the saved file is not this agent's file (${saved.path})`,
  )
  const pressed = requests.filter((r) => r.url === `/agent/${who}/pressed`).length
  need(pressed === 1, `${who}: the server received ${pressed} presses`)
  const listed = JSON.parse((await call('list_tabs', {})).text)
  need(
    listed.some((t) => t.tabId === id && t.url === `${site}/agent/${who}`),
    `${who}: list_tabs does not show its tab`,
  )
  await call('close_tab', { tabId: id })
  const [slowest, slowestMs] = times.reduce((x, y) => (y[1] > x[1] ? y : x))
  return { who, id, calls: times.length, ms: times.reduce((n, t) => n + t[1], 0), slowest, slowestMs }
}
const jobLine = (j) =>
  `${j.who}: ${j.calls} calls, ${j.ms} ms (slowest ${j.slowest} ${j.slowestMs} ms)`
async function together(jobs) {
  const settled = await Promise.allSettled(jobs)
  const failed = settled.filter((r) => r.status === 'rejected')
  need(
    !failed.length,
    `${failed.length} of ${jobs.length} agents failed: ${failed.map((r) => brief(r.reason.message)).join(' || ')}`,
  )
  const done = settled.map((r) => r.value)
  need(new Set(done.map((j) => j.id)).size === done.length, 'two agents were given the same tab')
  return done.map(jobLine).join('; ')
}

/** A lifecycle case: a fresh start, the case, then a stop that must leave nothing behind. */
let builtIn = true
// Lifecycle cases run only while every earlier case is proven to have left nothing running.
passed.add('isolated')
async function lifecycle(id, title, fn) {
  if (builtIn && opts['only-cases']) return
  await step(id, title, ['start', 'stop', 'isolated'], async () => {
    const before = instances.length
    let detail
    let failure
    try {
      let current = await startPlugin()
      detail = await fn(current, async () => (current = await startPlugin()))
    } catch (error) {
      failure = error
    }
    // Every plugin this case started, a partly started one included.
    const mine = instances.slice(before)
    const problems = []
    for (const one of mine)
      if (one.guardian.exitCode === null && one.guardian.signalCode === null)
        await stopPlugin(one).catch((error) => {
          problems.push(`the stop failed: ${brief(error.message)}`)
          if (one.guardian.connected) one.guardian.disconnect()
        })
    const groups = new Set(mine.map((one) => one.serverGroup).filter(Boolean))
    const leftOf = () =>
      processes().filter((p) => groups.has(p.pgid) || p.command.includes(root))
    let left = leftOf()
    if (left.length) {
      await sleep(5000)
      left = leftOf()
    }
    if (left.length) {
      problems.push(`it left ${left.length} processes behind: ${left.map((p) => brief(p.command)).join(' | ')}`)
      for (const one of left)
        try {
          process.kill(one.pid, 'SIGKILL')
        } catch {
          /* It ended on its own. */
        }
      await sleep(2000)
      const stuck = leftOf()
      if (stuck.length) {
        passed.delete('isolated')
        problems.push(`and ${stuck.length} could not be ended, so the later cases don't run`)
      }
    }
    if (failure && problems.length) throw new Error(`${failure.message}; then ${problems.join('; ')}`)
    if (failure) throw failure
    if (problems.length) throw new Error(`the case passed, then ${problems.join('; ')}`)
    return detail
  })
}

await lifecycle('agents-one-profile', 'Four agents work at once in one profile', async (plugin) => {
  const agents = await Promise.all([1, 2, 3, 4].map(() => connectAgent(plugin)))
  const shared = await newProfile(plugin, agents[0], 'together')
  return together(agents.map((agent, i) => agentJob(agent, shared, `agent-${i + 1}`)))
})

await lifecycle(
  'agents-own-profiles',
  'Three agents work at once, each in its own profile',
  async (plugin) => {
    const agents = await Promise.all([1, 2, 3].map(() => connectAgent(plugin)))
    const made = await Promise.all(
      agents.map((agent, i) => newProfile(plugin, agent, `own-${i + 1}`)),
    )
    return together(agents.map((agent, i) => agentJob(agent, made[i], `owner-${i + 1}`)))
  },
)

// One agent gets stuck; a second one, in the same profile, must do its whole job meanwhile.
const stuckCases = [
  {
    id: 'stuck-wait',
    title: "A waiting call doesn't block another agent",
    async stick(agent, inProfile) {
      const id = await openAndSee(agent, inProfile, `${site}/second`, 'Second made-up page')
      return track(
        agent.tool('wait_for', { tabId: id, text: 'text that never comes', timeoutMs: STUCK_MS }),
      )
    },
  },
  {
    id: 'stuck-navigation',
    title: "A page that never answers doesn't block another agent",
    arrived: '/never',
    async stick(agent, inProfile) {
      const id = await openAndSee(agent, inProfile, `${site}/second`, 'Second made-up page')
      return track(
        agent.tool('navigate', { tabId: id, url: `${otherSite}/never`, timeoutMs: STUCK_MS }),
      )
    },
  },
  {
    id: 'stuck-script',
    title: "A frozen page doesn't block another agent",
    arrived: '/spinning',
    async stick(agent, inProfile) {
      const id = await openAndSee(agent, inProfile, `${otherSite}/busy`, 'Busy page')
      const snapshot = (await within(CALL_MS, 'snapshot', agent.tool('snapshot', { tabId: id }))).text
      await within(CALL_MS, 'click', agent.tool('click', { tabId: id, ref: refOf(snapshot, 'Spin') }))
      await sleep(1000)
      return track(agent.tool('snapshot', { tabId: id, timeoutMs: STUCK_MS }))
    },
  },
  {
    id: 'stuck-dialog',
    title: "A page's open question doesn't block another agent",
    mayEnd: true,
    async stick(agent, inProfile) {
      const id = await openAndSee(agent, inProfile, `${site}/dialog`, 'Dialog page')
      const snapshot = (await within(CALL_MS, 'snapshot', agent.tool('snapshot', { tabId: id }))).text
      const call = track(agent.tool('click', { tabId: id, ref: refOf(snapshot, 'Ask') }))
      await sleep(2000)
      // The page's alert must be open, by the plugin's own account of the tab.
      call.stillStuck = async () => {
        const tabs = await agent.json('list_tabs', { profile: inProfile })
        return /open alert dialog/.test(tabs.find((t) => t.tabId === id)?.dialog ?? '')
      }
      return call
    },
  },
  {
    id: 'stuck-download',
    title: "A stalled download doesn't block another agent",
    arrived: '/stalled-file',
    async stick(agent, inProfile) {
      const id = await openAndSee(agent, inProfile, `${site}/stalled`, 'Download the stalled file')
      const snapshot = (await within(CALL_MS, 'snapshot', agent.tool('snapshot', { tabId: id }))).text
      return track(
        agent.tool('download', {
          tabId: id,
          ref: refOf(snapshot, 'Download the stalled file'),
          timeoutMs: STUCK_MS,
        }),
      )
    },
  },
]
for (const one of stuckCases)
  await lifecycle(one.id, one.title, async (plugin) => {
    const [holder, other] = await Promise.all([connectAgent(plugin), connectAgent(plugin)])
    const inProfile = await newProfile(plugin, holder, one.id)
    const asked = requests.length
    const call = await one.stick(holder, inProfile)
    await sleep(1500)
    need(
      one.mayEnd || !call.ended,
      `the call meant to stay stuck ended at once: ${brief(call.text)}`,
    )
    // A slow machine may take some seconds to send the request that gets stuck.
    if (one.arrived)
      await until(`the page receiving ${one.arrived}`, CALL_MS, () =>
        requests.slice(asked).some((r) => r.url === one.arrived),
      ).catch(() => need(false, `the page never received ${one.arrived}, so nothing was stuck`))
    if (call.stillStuck) need(await call.stillStuck(), 'no open alert on the tab before the other agent began')
    const how = () =>
      call.ended
        ? `the stuck call ${call.ok ? 'answered' : 'failed'} after ${call.ms} ms: "${brief(call.text)}"`
        : 'the stuck call was still pending'
    let job
    try {
      job = await agentJob(other, inProfile, `beside-${one.id}`)
    } catch (error) {
      throw new Error(`${error.message}; meanwhile ${how()}`)
    }
    if (call.stillStuck)
      need(await call.stillStuck(), 'the alert was no longer open when the other agent finished')
    const overlapped = !call.ended
    need(
      overlapped || one.mayEnd,
      `the stuck call ended before the other agent finished, so nothing was shown: ${how()}`,
    )
    await within(STUCK_MS + 15_000, 'the stuck call itself', call.done)
    return `the other agent, ${jobLine(job)}; ${overlapped ? 'it finished while the stuck call was pending; ' : ''}${how()}`
  })

await lifecycle(
  'give-up',
  'After a caller gives up on a stuck call, the same tab and another tab still answer',
  async (plugin) => {
    const [first, second] = await Promise.all([connectAgent(plugin), connectAgent(plugin)])
    const inProfile = await newProfile(plugin, first, 'give-up')
    const stuckTab = await openAndSee(first, inProfile, `${site}/second`, 'Second made-up page')
    const otherTab = await openAndSee(second, inProfile, `${site}/second`, 'Second made-up page')
    const caller = new AbortController()
    const asked = requests.length
    const abandoned = track(
      first.tool(
        'navigate',
        { tabId: stuckTab, url: `${otherSite}/never`, timeoutMs: 60_000 },
        caller.signal,
      ),
    )
    await sleep(3000)
    need(!abandoned.ended, `the call to give up on ended at once: ${brief(abandoned.text)}`)
    need(
      requests.slice(asked).some((r) => r.url === '/never'),
      'the navigation never reached the page, so nothing was given up on',
    )
    caller.abort()
    await within(5000, 'the caller ending its own call', abandoned.done)
    await sleep(500)
    const elsewhere = track(second.tool('snapshot', { tabId: otherTab }))
    await within(CALL_MS, 'another tab after giving up', elsewhere.done)
    need(elsewhere.ok, `another tab failed: ${brief(elsewhere.text)}`)
    // The same tab must answer, or say plainly why it can't, within the limit the call itself gives.
    const same = track(first.tool('snapshot', { tabId: stuckTab, timeoutMs: 10_000 }))
    await within(15_000, 'the same tab after giving up', same.done)
    need(
      same.ok || /earlier call|not ready|nothing was sent/i.test(same.text),
      `the same tab failed without saying why: ${brief(same.text)}`,
    )
    return `another tab answered in ${elsewhere.ms} ms; the same tab ${same.ok ? 'answered' : `said "${brief(same.text)}"`} after ${same.ms} ms`
  },
)

await lifecycle(
  'first-calls',
  'Ten times from a closed Chrome, the first calls all answer',
  async (plugin, restart) => {
    const inProfile = await newProfile(plugin, await connectAgent(plugin), 'first-calls')
    let current = plugin
    const times = []
    for (let round = 1; round <= 10; round++) {
      await stopPlugin(current)
      current = await restart()
      const agent = await connectAgent(current)
      const started = Date.now()
      try {
        await within(30_000, 'open_tab, snapshot and list_tabs', (async () => {
          const { tabId: id } = await agent.json('open_tab', {
            profile: inProfile,
            url: `${site}/second`,
          })
          const [, listed] = await Promise.all([
            agent.tool('snapshot', { tabId: id }),
            agent.json('list_tabs', {}),
          ])
          need(listed.some((t) => t.tabId === id), `list_tabs does not show ${id}`)
        })())
      } catch (error) {
        throw new Error(`round ${round} of 10: ${brief(error.message)}`)
      }
      times.push(Date.now() - started)
    }
    return `10 of 10; open_tab, snapshot and list_tabs together took ${Math.min(...times)}-${Math.max(...times)} ms`
  },
)

await lifecycle(
  'chrome-crash',
  'After Chrome crashes during a call, the call ends and the profile opens again',
  async (plugin) => {
    const [first, second] = await Promise.all([connectAgent(plugin), connectAgent(plugin)])
    const inProfile = await newProfile(plugin, first, 'chrome-crash')
    const id = await openAndSee(first, inProfile, `${site}/second`, 'Second made-up page')
    const waiting = track(
      first.tool('wait_for', { tabId: id, text: 'text that never comes', timeoutMs: STUCK_MS }),
    )
    await sleep(1000)
    need(!waiting.ended, `the call ended before Chrome was killed: ${brief(waiting.text)}`)
    const [browser] = browsers()
    const began = Date.now()
    process.kill(browser.pid, 'SIGKILL')
    await within(15_000, 'the call in flight when Chrome crashed', waiting.done)
    const endedMs = Date.now() - began
    need(
      !waiting.ok && /closed|disconnected|crash/i.test(waiting.text),
      `the call in flight did not end because Chrome went away: ${brief(waiting.text)}`,
    )
    const started = Date.now()
    await openAndSee(second, inProfile, `${site}/second`, 'Second made-up page')
    const againMs = Date.now() - started
    const running = browsers().filter((p) => folderOf(p) === folderOf(browser))
    need(running.length === 1, `${running.length} Chromes now use the profile`)
    return `the call in flight failed after ${endedMs} ms ("${brief(waiting.text)}"); another agent opened the profile again in ${againMs} ms; one Chrome on it`
  },
)

await lifecycle(
  'restart-in-use',
  'The plugin restarts while agents use it; the profile reopens with its older data',
  async (plugin, restart) => {
    const [first, second] = await Promise.all([connectAgent(plugin), connectAgent(plugin)])
    const inProfile = await newProfile(plugin, first, 'kept')
    // One value written well before the restart, as a sign-in would be, and one written just before.
    const older = 'storage older cookie older'
    const recent = 'storage recent cookie recent'
    await openAndSee(first, inProfile, `${site}/keep?key=older&set=older`, older)
    await sleep(SETTLE_MS)
    const oldTab = await openAndSee(first, inProfile, `${site}/keep?key=recent&set=recent`, recent)
    const folder = folderOf(browsers()[0])
    const waitingTab = await openAndSee(second, inProfile, `${site}/second`, 'Second made-up page')
    const waiting = track(
      second.tool('wait_for', {
        tabId: waitingTab,
        text: 'text that never comes',
        timeoutMs: STUCK_MS,
      }),
    )
    await sleep(1000)
    need(!waiting.ended, `the call ended before the restart: ${brief(waiting.text)}`)
    const began = Date.now()
    await stopPlugin(plugin)
    await within(10_000, 'the call in flight at the restart', waiting.done)
    const stopMs = Date.now() - began
    const afterStop = exitTypeIn(folder)
    const next = await connectAgent(await restart())
    const listed = JSON.parse(
      (await within(CALL_MS, 'list_browser_profiles', next.tool('list_browser_profiles', {}))).text,
    )
    need(
      listed.some((p) => p.name === inProfile && p.enabled),
      `the profile is not listed as enabled after the restart: ${brief(JSON.stringify(listed))}`,
    )
    const stale = track(next.tool('snapshot', { tabId: oldTab }))
    await within(CALL_MS, 'a tab id from before the restart', stale.done)
    need(
      !stale.ok && /unknown/i.test(stale.text),
      `a tab id from before the restart did not say it is unknown: ${brief(stale.text)}`,
    )
    need(
      !waiting.ok && /terminated|closed|fetch failed|socket/i.test(waiting.text),
      `the call in flight did not end because of the restart: ${brief(waiting.text)}`,
    )
    const oldNow = await stored(next, inProfile, 'older')
    const recentNow = await stored(next, inProfile, 'recent')
    need(
      oldNow.includes(older),
      `a value written ${SETTLE_MS / 1000} s before the restart is gone: ${oldNow}`,
    )
    need(
      afterStop === 'Normal' || afterStop === 'SessionEnded',
      `after the restart's stop the profile's exit_type is ${JSON.stringify(afterStop)}`,
    )
    recentWrite = { kept: recentNow.includes(recent), shows: recentNow }
    return `the call in flight failed ("${brief(waiting.text)}"), the stop took ${stopMs} ms; an old tab id says "${brief(stale.text)}"; the value written ${SETTLE_MS / 1000} s earlier was kept; the one written just before was ${recentNow.includes(recent) ? 'kept' : `LOST (${recentNow})`}; exit_type "${afterStop}"`
  },
)

// What the restart showed about a value written just before it, as a result of its own.
if (!opts['only-cases'])
  await step(
    'restart-recent-write',
    'A value written just before the restart is still there after it',
    ['restart-in-use'],
    async () => {
      need(recentWrite?.kept, `it was LOST: the page shows "${recentWrite?.shows}"`)
      return 'kept'
    },
  )

for (const loss of [
  {
    id: 'plugin-crash',
    title: 'After the plugin server is killed, a new start opens the same profile',
    end: (plugin) => process.kill(plugin.serverPid, 'SIGKILL'),
  },
  {
    id: 'host-gone',
    title: "After the guardian's channel to its host closes, a new start opens the same profile",
    // In the app the other end of that channel is the plugin service.
    end: (plugin) => plugin.guardian.disconnect(),
  },
])
  await lifecycle(loss.id, loss.title, async (plugin, restart) => {
    const agent = await connectAgent(plugin)
    const inProfile = await newProfile(plugin, agent, loss.id)
    const kept = `storage ${loss.id} cookie ${loss.id}`
    await openAndSee(agent, inProfile, `${site}/keep?set=${loss.id}`, kept)
    const [browser] = browsers()
    const folder = folderOf(browser)
    const began = Date.now()
    loss.end(plugin)
    const code = await within(20_000, 'the guardian ending', plugin.exited.then((c) => ({ c })))
    await nothingLeft(plugin, [browser.pid])
    const goneMs = Date.now() - began
    const exitType = exitTypeIn(folder)
    const next = await connectAgent(await restart())
    const id = await openAndSee(next, inProfile, `${site}/keep`, 'storage')
    const now = (await within(CALL_MS, 'snapshot', next.tool('snapshot', { tabId: id, mode: 'text' }))).text
    const shows = brief(now.split('\n\n').pop())
    return `everything ended in ${goneMs} ms (guardian ${code.c}); exit_type then "${exitType}"; the profile opened again; saved data ${shows.includes(kept) ? 'was kept' : `was NOT kept: "${shows}"`}`
  })

builtIn = false
for (const extra of extras)
  await extra.cases?.({
    lifecycle,
    connectAgent,
    newProfile,
    openAndSee,
    agentJob,
    jobLine,
    track,
    within,
    until,
    sleep,
    need,
    brief,
    refOf,
    site,
    otherSite,
    requests,
    processes,
    browsers,
    folderOf,
    exitTypeIn,
    stopPlugin,
    CALL_MS,
    STUCK_MS,
    sha256,
  })

// ---- always leave nothing running, and keep the evidence ----
for (const instance of instances) {
  const { guardian, runDir, number } = instance
  if (guardian.exitCode === null && guardian.signalCode === null) {
    // The guardian ends its own server group when its channel closes.
    if (guardian.connected) guardian.disconnect()
    await sleep(5000)
  }
  for (const name of ['exit.json', 'stderr.json']) {
    const file = path.join(runDir, name)
    if (existsSync(file))
      writeFileSync(path.join(evidence, `plugin-${number}-${name}`), readFileSync(file))
  }
}
pages.closeAllConnections()
pages.close()
const ok = results.every((r) => r.status === 'PASS')
const count = (name) => {
  const mine = results.filter((r) => r.group === name)
  return `${name} ${mine.filter((r) => r.status === 'PASS').length} of ${mine.length}`
}
const verdict = `${rehearsal ? 'REHEARSAL ' : ''}${ok ? 'PASS' : 'FAIL'}: Chrome plugin ${opts.version}, ${count('basic')}, ${count('lifecycle')} passed`
writeFileSync(path.join(evidence, 'result.json'), JSON.stringify({ verdict, results }, null, 2) + '\n')
console.log(verdict)
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `## ${verdict}\n\n| Group | Step | Result | Detail |\n| --- | --- | --- | --- |\n` +
      results
        .map(
          (r) =>
            `| ${r.group} | ${r.title} | ${r.status} | ${r.detail.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|')} |`,
        )
        .join('\n') +
      '\n',
  )
if (ok) rmSync(root, { recursive: true, force: true })
process.exit(ok ? 0 : 1)
