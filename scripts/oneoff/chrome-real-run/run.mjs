// Shows one packaged Chrome plugin working in a real Google Chrome, on a machine that is thrown away.
// The packaged plugin runs under the app's own guardian and plugin Node (this script stands in for the
// app's host code that sets them up), with fresh folders, a new
// made-up profile and two made-up pages served from this machine. It uses the real account's Keychain,
// so run it only on a disposable machine.
//
//   <plugin node> run.mjs --archive <chrome-<os>-<cpu>.tar.gz> --sha256 <hex> --version <x.y.z>
//       --app <BroCrew checkout> --out <new evidence folder>
//
// --chrome <path> and --temporary-profile exist to rehearse this script away from a Mac; a run made
// with either is marked REHEARSAL and says nothing about a release.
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

const { values: opts } = parseArgs({
  options: {
    archive: { type: 'string' },
    sha256: { type: 'string' },
    version: { type: 'string' },
    app: { type: 'string' },
    out: { type: 'string' },
    chrome: { type: 'string' },
    'temporary-profile': { type: 'boolean' },
  },
})
for (const name of ['archive', 'sha256', 'version', 'app', 'out'])
  if (!opts[name]) throw new Error(`--${name} is required`)
if (process.env.GITHUB_ACTIONS !== 'true' && !opts.chrome)
  throw new Error('this starts the real Google Chrome: run it only on a disposable hosted machine')
const rehearsal = Boolean(opts.chrome || opts['temporary-profile'])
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

// ---- steps ----
const results = []
const passed = new Set()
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
  const result = { id, title, status, detail, ms: Date.now() - started }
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
let guardian
let runDir
let origin
let tokens
let session
let rpcId = 0
let tabId
let secondTabId
let profileDir
let browserPid
let stopped
let serverGroup
const guardianSaid = []
const profile = 'release-check'
let profileName = profile

async function rpc(method, params, notification = false) {
  const response = await fetch(origin + manifest.server.mcpPath, {
    method: 'POST',
    signal: AbortSignal.timeout(90_000),
    headers: {
      authorization: `Bearer ${tokens.mcpToken}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...(session ? { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' } : {}),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      ...(notification ? {} : { id: ++rpcId }),
      method,
      params,
    }),
  })
  session ??= response.headers.get('mcp-session-id') ?? undefined
  const text = await response.text()
  need(response.ok, `${method} answered HTTP ${response.status}`)
  if (notification) return
  const messages = (response.headers.get('content-type') ?? '').includes('text/event-stream')
    ? text
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [JSON.parse(text)]
  const answer = messages.find((m) => m.id === rpcId)
  need(answer, `${method} got no answer`)
  need(!answer.error, `${method}: ${answer.error?.message}`)
  return answer.result
}
async function tool(name, args) {
  const result = await rpc('tools/call', { name, arguments: args })
  const text = result.content.find((c) => c.type === 'text')?.text ?? ''
  // The plugin answers some of its own errors (an unknown tab, a busy tab) without the error flag.
  need(!result.isError && !text.startsWith('Error: '), `${name} failed: ${text}`)
  return { text, content: result.content }
}
const toolJson = async (name, args) => JSON.parse((await tool(name, args)).text)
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
  const host = path.join(root, 'host')
  const home = path.join(host, 'data', 'chrome')
  const shared = path.join(root, 'appData', '@brobot2', 'shared', 'chrome')
  const runId = randomUUID()
  runDir = path.join(host, 'runs', runId)
  for (const dir of [home, shared, runDir, ...['downloads', 'files', 'tmp'].map((d) => path.join(home, d))])
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  tokens = { mcpToken: randomBytes(32).toString('hex'), adminToken: randomBytes(32).toString('hex') }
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
    BROCREW_PLUGIN_OWNER_ID: randomUUID(),
    BROCREW_PLUGIN_OWNER_LABEL: 'the default workspaces',
    BROCREW_CHROME_DATA: home,
    BROCREW_CHROME_AUTH: path.join(runDir, 'auth.json'),
    BROCREW_CHROME_PORT: '0',
    ...(opts.chrome ? { BROCREW_CHROME_EXECUTABLE: opts.chrome } : {}),
  }
  const resources = path.resolve(opts.app, 'apps/desktop/resources/plugin-host')
  guardian = fork(path.join(resources, 'guardian.mjs'), [path.join(runDir, 'launch.json')], {
    execPath: process.execPath,
    execArgv: [],
    cwd: home,
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    env,
  })
  let guardianError = ''
  guardian.stderr.on('data', (chunk) => (guardianError = (guardianError + chunk).slice(-8000)))
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no listening message within 30 s')), 30_000)
    guardian.on('message', (m) => {
      guardianSaid.push(m)
      if (m.type === 'group') {
        serverGroup = m.pid
        guardian.send({ ...m, type: 'admit' })
      } else if (m.type === 'listening') {
        clearTimeout(timer)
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
  origin = `http://127.0.0.1:${port}`
  const health = await fetch(origin + '/healthz', {
    headers: { authorization: `Bearer ${tokens.adminToken}` },
    signal: AbortSignal.timeout(15_000),
  }).then((r) => r.json())
  need(health.ok === true && health.version === opts.version, `health: ${JSON.stringify(health)}`)
  const hello = await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'chrome-release-check', version: '1' },
  })
  need(hello.serverInfo.version === opts.version, `MCP version ${hello.serverInfo.version}`)
  await rpc('notifications/initialized', {}, true)
  const { tools } = await rpc('tools/list', {})
  return `Node ${process.version}, health and MCP answer ${opts.version}, ${tools.length} tools; the launch settings are rebuilt by this script, the app's own host code is not run`
})

await step('profile', 'A new made-up Chrome profile is created', ['start'], async () => {
  const made = await toolJson(
    'create_browser_profile',
    opts['temporary-profile']
      ? { name: profile, temporary: true }
      : { name: profile, description: 'Made-up profile for a release check' },
  )
  need(made.enabled === true, `the profile is not enabled: ${JSON.stringify(made)}`)
  profileName = made.name
  const listed = await toolJson('list_browser_profiles', {})
  need(
    listed.length === 1 && listed[0].name === profileName && listed[0].open === false,
    `profiles: ${JSON.stringify(listed)}`,
  )
  return `"${profileName}", the only profile, enabled, extensions ${listed[0].allowExtensions ? 'on' : 'off'}`
})

await step('open-window-diagnostic', 'The Settings Open window request is observed twice', ['profile'], async () => {
  const observations = []
  const chromeRoots = () =>
    processes().filter((p) =>
      p.command.includes(`--user-data-dir=${root}/`) && !p.command.includes('--type='),
    )
  const record = () =>
    writeFileSync(path.join(evidence, 'open-window-observations.json'), JSON.stringify(observations))
  const sampleTabs = async (started, samples) => {
    const snapshot = { ms: Date.now() - started, tabs: null }
    samples.push(snapshot)
    record()
    let tabs = null
    try {
      tabs = await toolJson('list_tabs', { profile: profileName })
      snapshot.tabs = tabs.length
    } catch (error) {
      snapshot.tabsError = error instanceof Error ? error.name : 'unknown'
    }
    snapshot.ms = Date.now() - started
    record()
    return tabs
  }
  const waitClosed = async (label) => {
    const deadline = Date.now() + 10_000
    for (;;) {
      const tabs = await toolJson('list_tabs', { profile: profileName })
      const roots = chromeRoots().length
      if (Date.now() <= deadline && tabs.length === 0 && roots === 0) return
      if (Date.now() > deadline) throw new Error(`${label} did not close within 10 s`)
      await sleep(200)
    }
  }
  for (let attempt = 1; attempt <= 2; attempt++) {
    const started = Date.now()
    const observation = { attempt, processSamples: [], tabSamples: [] }
    observations.push(observation)
    const captureProcess = () => {
      try {
        observation.processSamples.push({ ms: Date.now() - started, chromeRoots: chromeRoots().length })
      } catch (error) {
        observation.processSamples.push({ ms: Date.now() - started, error: error instanceof Error ? error.name : 'unknown' })
      }
      record()
    }
    captureProcess()
    const timer = setInterval(captureProcess, 200)
    try {
    const request = fetch(`${origin}/v1/configuration`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokens.adminToken}`,
        'x-brocrew-actor': 'panel',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ configRevision: 0, payload: { action: 'open-window', profile: profileName } }),
      signal: AbortSignal.timeout(30_000),
    }).then(async (response) => {
      observation.response = { status: response.status }
      record()
      try {
        observation.response.body = (await response.text()).slice(0, 180)
      } catch (error) {
        observation.response.bodyError = error instanceof Error ? error.name : 'unknown'
      }
      record()
      return observation.response
    }, (error) => {
      observation.response = { error: error instanceof Error ? error.name : 'unknown' }
      record()
      return observation.response
    })
    for (const at of [150, 500, 1_000, 2_000, 4_000, 8_000]) {
      await sleep(Math.max(0, at - (Date.now() - started)))
      await sampleTabs(started, observation.tabSamples)
    }
    await request
    await sampleTabs(started, observation.tabSamples)
    await sleep(2_000)
    const lastTabs = await sampleTabs(started, observation.tabSamples)
    record()
    if (!lastTabs) throw new Error('Open window tab observation unavailable')
    if (attempt === 1 && lastTabs.length) {
      observation.forcedCloseBeforeSecond = true
      record()
      for (const tab of lastTabs) await tool('close_tab', { tabId: tab.tabId })
      await waitClosed('controlled first window')
      await sampleTabs(started, observation.tabSamples)
    }
    if (attempt === 1 && !lastTabs.length) await waitClosed('first window')
    } finally {
      clearInterval(timer)
    }
  }
  const remaining = await toolJson('list_tabs', { profile: profileName })
  for (const tab of remaining) await tool('close_tab', { tabId: tab.tabId })
  await waitClosed('diagnostic windows')
  return JSON.stringify(observations)
})

await step('open', 'open_tab opens a page in the real Google Chrome', ['profile', 'open-window-diagnostic'], async () => {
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
  const runId = path.basename(runDir)
  const gone = new Promise((resolve) => guardian.once('exit', resolve))
  guardian.send({ channel: 'brocrew-plugin-node:v1', runId, type: 'stop' })
  const exitCode = await Promise.race([gone, sleep(20_000).then(() => 'still running')])
  stopped = guardianSaid.find((m) => m.type === 'stopped')
  need(exitCode === 0 && stopped?.exited === true, `guardian ${exitCode}, ${JSON.stringify(stopped)}`)
  let left = []
  await until('every process of this run ending', 15_000, () => {
    left = processes().filter(
      (p) => p.pgid === serverGroup || p.pid === browserPid || p.command.includes(root),
    )
    return left.length === 0
  }).catch((error) => {
    throw new Error(
      `${error.message}: ${left.map((p) => `${p.pid} ${p.command.slice(0, 160)}`).join(' | ')}`,
    )
  })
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

// ---- always leave nothing running, and keep the evidence ----
if (guardian && guardian.exitCode === null && guardian.signalCode === null) {
  // The guardian ends its own server group when its channel closes.
  guardian.disconnect()
  await sleep(5000)
}
pages.closeAllConnections()
pages.close()
if (runDir)
  for (const name of ['exit.json', 'stderr.json']) {
    const file = path.join(runDir, name)
    if (existsSync(file)) writeFileSync(path.join(evidence, name), readFileSync(file))
  }
const ok = results.every((r) => r.status === 'PASS')
const verdict = `${rehearsal ? 'REHEARSAL ' : ''}${ok ? 'PASS' : 'FAIL'}: Chrome plugin ${opts.version}, ${results.filter((r) => r.status === 'PASS').length} of ${results.length} steps passed`
writeFileSync(path.join(evidence, 'result.json'), JSON.stringify({ verdict, results }, null, 2) + '\n')
console.log(verdict)
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `## ${verdict}\n\n| Step | Result | Detail |\n| --- | --- | --- |\n` +
      results
        .map((r) => `| ${r.title} | ${r.status} | ${r.detail.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|')} |`)
        .join('\n') +
      '\n',
  )
if (ok) rmSync(root, { recursive: true, force: true })
process.exit(ok ? 0 : 1)
