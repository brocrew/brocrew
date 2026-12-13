import { createAppLifetime } from '../src/main/app-lifetime'
import { deferred } from './helpers/quit-open-list-cases'
import { createMemoryJournalLifetime } from '../src/main/memory-journal-lifetime'
import { captureLog } from './lib/log-file'
import { createPluginStartupTrace } from '../src/main/plugins/startup-failure'
import { fileURLToPath } from 'node:url'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { pinTheDataFolder, workspaceStartup, type PinnableApp } from '../src/main/data-folder'
import { workspaceLaunchMessage } from '../src/main/workspace-routing'
import { ExistingWorkspace, WorkspaceUnavailable } from '../src/main/workspace-startup'
import { createRecoveryService, inspect } from '../src/main/recovery/coordinator'
import { nodeFs as recoveryFiles } from '../src/main/recovery/files'
import { openDatabase } from '../src/main/db/connection'
import { createSqliteDraftStorage } from '../src/main/database/sqlite/workspace/drafts'
import { themeRoots } from '../src/main/themes/state'
import { ThemeStore } from '../src/main/themes/store'
import {
  BUILT_IN_THEME_IDS,
  HIDDEN_BASE_THEME_IDS,
  themeDefaultsFor,
} from '../src/main/themes/defaults'
import { checkTheCopyHere } from './helpers/check-the-copy-here'

const hooks = vi.hoisted(() => ({
  afterStat: undefined as ((file: unknown) => void) | undefined,
  beforeMkdir: undefined as ((file: unknown) => void) | undefined,
}))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    mkdir: (...args: Parameters<typeof fs.mkdir>) => {
      hooks.beforeMkdir?.(args[0])
      return fs.mkdir(...args)
    },
  }
})
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    statSync: (...args: Parameters<typeof fs.statSync>) => {
      const result = fs.statSync(...args)
      hooks.afterStat?.(args[0])
      return result
    },
  }
})
let root: string, workspace: string, appData: string
const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'fictional-existing-workspace-'))
  workspace = join(root, 'copper')
  appData = join(root, 'app-data')
  const config = join(appData, '@brobot2')
  mkdirSync(config, { recursive: true })
  mkdirSync(workspace)
  writeFileSync(join(workspace, 'brobot2.sqlite'), '')
  writeFileSync(
    join(config, 'workspace-policy.json'),
    JSON.stringify({
      version: 1,
      firstWorkspace: workspace,
      developmentForbidden: [workspace],
    }),
  )
  writeFileSync(
    join(config, 'packaged-workspaces.json'),
    JSON.stringify({ version: 1, workspaces: [{ path: workspace, lastOpenedAt: 1 }] }),
  )
})
afterEach(() => {
  hooks.afterStat = undefined
  hooks.beforeMkdir = undefined
  rmSync(root, { recursive: true, force: true })
})
function app(): PinnableApp {
  let selected = workspace
  return {
    isPackaged: true,
    getPath: (name) => (name === 'appData' ? appData : selected),
    setPath: (_name, path) => {
      selected = path
    },
    commandLine: { hasSwitch: (name) => name === 'brobot-hidden' },
  }
}
const index = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
const parsed = ts.createSourceFile('index.ts', index, ts.ScriptTarget.ESNext, true)
const recovery = ts.createSourceFile(
  'workspace-startup-recovery.ts',
  readFileSync(new URL('../src/main/workspace-startup-recovery.ts', import.meta.url), 'utf8'),
  ts.ScriptTarget.ESNext,
  true,
)
const recoveryFactory = recovery.statements.find(
  (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'createWorkspaceStartupRecovery',
) as ts.FunctionDeclaration

function declaration(name: string, statements = parsed.statements): string {
  const node = statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name)
  if (!node) throw new Error(`missing startup function ${name}`)
  return node.getText()
}

async function startup(
  fake: PinnableApp,
  beforeThemes?: () => void,
  trace = createPluginStartupTrace(),
  beforeCheck?: () => void,
  runtime?: {
    memoryJournal: ReturnType<typeof createMemoryJournalLifetime>
    createRuntimeHost: () => Promise<object>
    registerIpc: () => void
  },
) {
  const lines: string[] = [],
    exits: number[] = [],
    stores: ThemeStore[] = []
  let databaseStarts = 0
  const begin = index.indexOf(
    "      let finishStartupPhase = pluginStartupTrace.begin('workspace-recovery', 'startup')",
  )
  const endLine = '      registerIpc(host, localZone, drafts)'
  const end = index.indexOf(endLine, begin) + endLine.length
  expect(begin).toBeGreaterThan(0)
  const context = {
    pluginStartupTrace: trace,
    memoryJournal: runtime?.memoryJournal ?? createMemoryJournalLifetime(() => null),
    localZone: null,
    app: Object.assign(fake, {
      getVersion: () => '0.0.0',
      commandLine: { ...fake.commandLine, getSwitchValue: () => '' },
    }),
    workspaceStartup,
    pinTheDataFolder,
    updateReopenAtLaunch: null,
    WorkspaceUnavailable,
    workspaceLaunchMessage,
    recoveryFiles,
    RECOVERY_FAULT_SWITCH: 'fictional-no-fault',
    buildIdentity: () => ({ commit: '' }),
    resolveMigrationsFolder: () => migrations,
    ownershipFrom: () => ({ ask: async () => 'unknown' }),
    createRecoveryService,
    compactDataBeforeOpen: async () => workspaceStartup(fake)?.assertDatabase(),
    withRecoveryWork: <T>(work: () => Promise<T>) => work(),
    recoveryCopyVerifier: { verify: checkTheCopyHere, stop: async () => {} },
    recoveryCopyHasher: { verify: checkTheCopyHere, stop: async () => {} },
    recoveryCaptureAbort: new AbortController(),
    mainThreadWork: { timed: <T>(_what: string, work: () => T): T => work() },
    buildLineage: async () => [],
    recoveryService: null,
    theOneAppAnswer: null,
    checkingTheData: false,
    workingTimer: null,
    workingOnNow: null,
    thisBuildsMigrations: null,
    closedWhileCheckingSaid: false,
    startFailed: false,
    theDataOpened: false,
    recoveryCalls: null,
    sayWorkingIfItTakesLong: () => {},
    performance,
    clearTimeout,
    sayAtOnce: (line: string) => lines.push(line),
    endTheProcess: (code: number) => exits.push(code),
    endInRecovery: (verdict: { detail: string }) => {
      lines.push(verdict.detail)
      exits.push(1)
    },
    whatAFailedStartEndsOn: async (error: Error) => ({ kind: 'failed', detail: error.message }),
    stopWhatTheStartStarted: async () => {},
    presentation: { hidden: fake.commandLine.hasSwitch('brobot-hidden') },
    dialog: { showErrorBox: (_title: string, line: string) => lines.push(line) },
    console: { error: (line: string) => lines.push(line) },
    keepTheSystemZone: () => {
      beforeThemes?.()
      return {}
    },
    readLocalTimeFrom: () => {},
    BrowserWindow: { getAllWindows: () => [] },
    host: null,
    LOCAL_ZONE_MOVED_CHANNEL: '',
    themes: null,
    ThemeStore: class extends ThemeStore {
      constructor(options: ConstructorParameters<typeof ThemeStore>[0]) {
        super({ ...options, watch: () => () => {} })
        stores.push(this)
      }
    },
    themeRoots,
    themeDefaultsFor,
    BUILT_IN_THEME_IDS,
    HIDDEN_BASE_THEME_IDS,
    process: { resourcesPath: join(root, 'resources') },
    __dirname: root,
    join,
    themePictureSampler: () => () => null,
    nativeImage: {},
    themeProblem: () => 'fictional',
    shell: { trashItem: async () => {}, openPath: async () => '' },
    stopThemeIpc: null,
    registerThemeIpc: () => () => {},
    ipcMain: {},
    openTheDatabaseOffMain: async () => {},
    initDatabase: () => {
      databaseStarts++
      return {}
    },
    createSqliteDraftStorage,
    createRuntimeHost: runtime?.createRuntimeHost ?? (() => ({})),
    registerIpc: runtime?.registerIpc ?? vi.fn(),
  }
  const prefixBegin = index.indexOf('try {\n  pinTheDataFolder(app')
  const prefixEnd = index.indexOf('\nnameTheAppToWindows(app)', prefixBegin)
  expect(prefixBegin).toBeGreaterThan(0)
  expect(prefixEnd).toBeGreaterThan(prefixBegin)
  Object.assign(context.app, { exit: (code: number) => exits.push(code) })
  runInNewContext(
    ts.transpileModule(index.slice(prefixBegin, prefixEnd), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText,
    context,
  )
  if (exits.length) return { lines, exits, databaseStarts, exists: existsSync(workspace) }
  beforeCheck?.()
  const code =
    [
      declaration('theRecoveryService', recoveryFactory.body!.statements),
      declaration('theVerdictBeforeTheData', recoveryFactory.body!.statements),
      declaration('endAFailedStart'),
      declaration('stopCheckingTheData'),
      `const checking = () => { checkingTheData = true }
      const settled = stopCheckingTheData
      const log = sayAtOnce
      const working = sayWorkingIfItTakesLong
      const progress = () => {}
      const startupRecovery = {
        theVerdictBeforeTheData, compactDataBeforeOpen, openTheDatabaseOffMain,
        get aborted() { return recoveryCaptureAbort.signal.aborted }
      }`,
    ].join('\n') +
    `\n;(async () => { const ownership = 'unknown'; try { ${index.slice(begin, end)} } catch(error) { pluginStartupTrace.failure('app-startup', error, 'all'); await endAFailedStart(error, ownership) } })()`
  try {
    await runInNewContext(
      ts.transpileModule(code, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
      }).outputText,
      context,
    )
  } finally {
    for (const store of stores) await store.close()
  }
  return { lines, exits, databaseStarts, exists: existsSync(workspace) }
}

it('configured startup: removal after the pin stat exits before recovery, themes or database can recreate it', async () => {
  const fake = app()
  let removed = false
  hooks.afterStat = (file) => {
    if (file === workspace && !removed) {
      removed = true
      rmSync(workspace, { recursive: true })
    }
  }
  expect(await startup(fake)).toEqual({
    lines: ["BroCrew couldn't open this workspace. Choose another workspace."],
    exits: [1],
    databaseStarts: 0,
    exists: false,
  })
  expect(removed).toBe(true)
})

it('configured startup: removal after recovery also refuses before themes can recreate the root', async () => {
  const fake = app()
  pinTheDataFolder(fake)
  expect(await startup(fake, () => rmSync(workspace, { recursive: true }))).toEqual({
    lines: ["BroCrew couldn't open this workspace. Choose another workspace."],
    exits: [1],
    databaseStarts: 0,
    exists: false,
  })
})

it('configured startup: removal at the theme mkdir never recreates its parent', async () => {
  const fake = app()
  hooks.beforeMkdir = (file) => {
    if (file === join(workspace, 'themes')) rmSync(workspace, { recursive: true })
  }
  expect(await startup(fake)).toEqual({
    lines: ["BroCrew couldn't open this workspace. Choose another workspace."],
    exits: [1],
    databaseStarts: 0,
    exists: false,
  })
})

it('configured startup refuses an absent database before creating the hidden theme library', async () => {
  rmSync(join(workspace, 'brobot2.sqlite'))
  expect(await startup(app())).toEqual({
    lines: ["BroCrew couldn't open this workspace. Choose another workspace."],
    exits: [1],
    databaseStarts: 0,
    exists: true,
  })
  expect(existsSync(join(workspace, 'themes'))).toBe(false)
  expect(existsSync(join(workspace, 'brobot2.sqlite'))).toBe(false)
})

it('configured recovery names a missing database, ordinary new workspaces still open', async () => {
  rmSync(join(workspace, 'brobot2.sqlite'))
  const deps = {
    userData: workspace,
    buildMigrationsFolder: migrations,
    verifyCopy: checkTheCopyHere,
    appVersion: '0.0.0',
    build: null,
    packaged: true,
    ownership: async () => 'unknown' as const,
  }
  expect(await inspect({ ...deps, requireExistingDatabase: true })).toMatchObject({
    kind: 'failed',
    detail: expect.stringContaining(join(workspace, 'brobot2.sqlite')),
    canRetry: false,
  })
  expect(await inspect(deps)).toMatchObject({ kind: 'open' })
  expect(existsSync(join(workspace, 'brobot2.sqlite'))).toBe(false)
})

it('recovery folder creation cannot recreate its workspace root, even with recursive requested', async () => {
  const existing = new ExistingWorkspace(workspace)
  await existing.mkdir(join(workspace, 'backups', 'fictional'), { recursive: true, mode: 0o700 })
  expect(existsSync(join(workspace, 'backups', 'fictional'))).toBe(true)
  await expect(existing.mkdir(join(workspace, 'backups', 'fictional'))).rejects.toMatchObject({
    code: 'EEXIST',
  })
  await expect(existing.mkdir(join(workspace, 'absent-parent', 'child'))).rejects.toMatchObject({
    code: 'ENOENT',
  })
  expect(existsSync(join(workspace, 'absent-parent'))).toBe(false)
  const blocked = join(workspace, 'not-a-folder')
  writeFileSync(blocked, 'keep this file')
  await expect(existing.mkdir(join(blocked, 'child'), { recursive: true })).rejects.toMatchObject({
    message: `${blocked}: not a directory`,
    cause: { code: 'EEXIST', path: blocked },
  })
  expect(readFileSync(blocked, 'utf8')).toBe('keep this file')
  rmSync(workspace, { recursive: true })
  await expect(
    existing.mkdir(join(workspace, 'recovery', 'staged'), { recursive: true }),
  ).rejects.toMatchObject({ code: 'ENOENT' })
  expect(existsSync(workspace)).toBe(false)
})

it('the existing-database open cannot create an empty database after its last check', () => {
  rmSync(join(workspace, 'brobot2.sqlite'))
  expect(() => openDatabase(join(workspace, 'brobot2.sqlite'), { fileMustExist: true })).toThrow()
  expect(existsSync(join(workspace, 'brobot2.sqlite'))).toBe(false)
})

it('main passes the must-exist option into SQLite when the database disappears at open', () => {
  const fake = app()
  pinTheDataFolder(fake)
  const connections: ReturnType<typeof openDatabase>[] = []
  const context = {
    app: fake,
    workspaceStartup,
    join,
    databaseFile: (userData: string) => join(userData, 'brobot2.sqlite'),
    openDatabase: (file: string, options?: { fileMustExist: boolean }) => {
      rmSync(file)
      const db = openDatabase(file, options)
      connections.push(db)
      return db
    },
    db: null,
    presentation: { hidden: false },
  }
  try {
    expect(() =>
      runInNewContext(
        ts.transpileModule(`${declaration('initDatabase')}\ninitDatabase()`, {
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
        }).outputText,
        context,
      ),
    ).toThrow(join(workspace, 'brobot2.sqlite'))
    expect(existsSync(join(workspace, 'brobot2.sqlite'))).toBe(false)
  } finally {
    for (const db of connections) db.close()
  }
})

it('a first visible launch with no app-data folder yet makes its theme library and opens', async () => {
  rmSync(appData, { recursive: true })
  rmSync(join(workspace, 'brobot2.sqlite'))
  let selected = workspace
  const fresh: PinnableApp = {
    isPackaged: false,
    getPath: (name) => (name === 'appData' ? appData : selected),
    setPath: (_name, path) => {
      selected = path
    },
    commandLine: { hasSwitch: (name) => name === 'user-data-dir' },
  }
  expect(await startup(fresh)).toEqual({ lines: [], exits: [], databaseStarts: 1, exists: true })
  expect(existsSync(join(appData, '@brobot2', 'themes'))).toBe(true)
})

it('withholds startup IPC when the pending Host returns during the first quit step', async () => {
  const atHost = deferred()
  const releaseHost = deferred()
  const recording = deferred()
  const finishRecording = deferred()
  const registerIpc = vi.fn()
  const memoryJournal = createMemoryJournalLifetime(() => null)
  const before = index.indexOf('  announceClosing: () => {')
  const after = index.indexOf('  closeAllSessions:', before)
  const announceClosing = runInNewContext(`({${index.slice(before, after)}}).announceClosing`, {
    memoryJournal,
    BrowserWindow: { getAllWindows: () => [] },
  }) as () => void
  const lifetime = createAppLifetime({
    announceClosing,
    recordOpenSessions: () => {
      recording.resolve()
      return finishRecording.promise
    },
    closeAllSessions: async () => {},
    stopArchiveWork: vi.fn(),
    drainArchiveWork: async () => {},
    closeDatabase: vi.fn(),
    quit: vi.fn(),
    exit: vi.fn(),
    armLastResort: vi.fn(),
    log: vi.fn(),
    now: Date.now,
  })
  const boot = startup(app(), undefined, undefined, undefined, {
    memoryJournal,
    createRuntimeHost: async () => {
      atHost.resolve()
      await releaseHost.promise
      return {}
    },
    registerIpc,
  })
  try {
    await atHost.promise
    lifetime.beforeQuit({ preventDefault: vi.fn() })
    await recording.promise
    releaseHost.resolve()
    expect((await boot).databaseStarts).toBe(1)
    expect(registerIpc).not.toHaveBeenCalled()
  } finally {
    releaseHost.resolve()
    finishRecording.resolve()
    await lifetime.shuttingDown
  }
})

it('configured startup on existing data reaches the database', async () => {
  const fake = app()
  pinTheDataFolder(fake)
  expect(await startup(fake)).toEqual({ lines: [], exits: [], databaseStarts: 1, exists: true })
})

it('the actual app startup records recovery before database/themes and retains a refusal without creating a plugin root', async () => {
  const captured = await captureLog()
  try {
    await startup(app())
    await vi.waitFor(async () =>
      expect(await captured.text()).toContain('themes-database-runtime-host end'),
    )
    const log = await captured.text()
    expect(log.indexOf('workspace-recovery start')).toBeLessThan(
      log.indexOf('workspace-recovery end'),
    )
    expect(log.indexOf('workspace-recovery end')).toBeLessThan(
      log.indexOf('themes-database-runtime-host start'),
    )
    await startup(app(), undefined, createPluginStartupTrace(), () =>
      rmSync(join(workspace, 'brobot2.sqlite')),
    )
    await vi.waitFor(async () =>
      expect(await captured.text()).toContain('workspace-recovery failure'),
    )
    expect(existsSync(join(workspace, 'plugins'))).toBe(false)
  } finally {
    await captured.close()
  }
})
