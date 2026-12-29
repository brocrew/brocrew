// The agent host's package entries, as its package.json declares them.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- dependency-cruiser loads this config as CommonJS.
const hostEntries = Object.values(require('../../packages/runtime/package.json').exports)
  .map((entry) => entry.default.replace(/^\.\//, '').replaceAll('.', '\\.'))
  .join('|')

const layer = (name, from, to) => ({
  name,
  severity: 'error',
  from: { path: `^apps/desktop/src/${from}/` },
  to: { path: `^apps/desktop/src/(${to})/` },
})

const databaseEntries = [
  '^apps/desktop/src/main/database/index\\.ts$',
  '^apps/desktop/src/main/db/session-store\\.ts$',
  '^apps/desktop/src/main/database/sqlite/evidence/provider-database\\.ts$',
  '^apps/desktop/src/main/database/sqlite/workspace/provider-connection-rows\\.ts$',
  '^apps/desktop/src/main/database/sqlite/evidence/recovery\\.ts$',
  '^apps/desktop/src/main/db/open-workspace-database\\.ts$',
  '^apps/desktop/src/main/db/event-retention\\.ts$',
  '^apps/desktop/src/main/db/compact\\.ts$',
]

const databaseTypeEntries = [
  ...databaseEntries,
  '^apps/desktop/src/main/db/connection\\.ts$',
  '^apps/desktop/src/main/db/conversation-tree\\.ts$',
]
const others = (providers, index) => providers.filter((_, at) => at !== index).join('|')

const componentFiles = (names) =>
  `^apps/desktop/src/renderer/src/components/(${names.join('|')})\\.vue$`
const pages = componentFiles([
  'ConversationPane',
  'FilesPage',
  'LinkedHistory',
  'NewConversation',
  'ReadingPane',
  'RecentActivity',
  'ScheduledPage',
  'SessionLibrary',
  'SettingsScreen',
  'TeamWorkspace',
  'WaitingOnYou',
])
const smallComponents = componentFiles([
  'BackButton',
  'CardEmpty',
  'CardSection',
  'CardTime',
  'CheckAgainButton',
  'CloseOverlayButton',
  'ConfirmPress',
  'CopyButton',
  'DocumentBody',
  'DocumentViewerFrame',
  'ErrorDetails',
  'FolderButton',
  'IconSprite',
  'ListDialogShell',
  'ListFilters',
  'LoadingCards',
  'MarkdownWords',
  'NoteBox',
  'OverlayHost',
  'PaperSheet',
  'PathFailure',
  'PathsInText',
  'PrintedText',
  'ProgressBar',
  'SavedPage',
  'SearchBox',
  'SegmentedControl',
  'SheetHistoryButton',
  'SheetShell',
  'SheetTab',
  'TabStrip',
  'TitledSheet',
])

module.exports = {
  forbidden: [
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
    { name: 'not-to-unresolvable', severity: 'error', from: {}, to: { couldNotResolve: true } },
    {
      name: 'neutral-not-to-provider-adapters',
      severity: 'error',
      from: {
        path: '^(apps/desktop/src/|packages/shared/src/)',
        // A connection folder may reach its own provider's runtime; the rules below keep it there.
        // The agent host's one composition file names its providers.
        pathNot:
          '^apps/desktop/src/(main/(providers/(index\\.ts$|provider-table\\.ts$|worker-safe\\.ts$|workspace-layout\\.mjs$|claude/|codex/|opencode/)|connections/(claude|codex|opencode)/)|server/main\\.ts$)',
      },
      to: {
        path: '^(apps/desktop/src/main/providers/(claude|codex|opencode)/|packages/runtime/src/(claude|codex|opencode)(/|\\.ts$))',
      },
    },
    {
      name: 'portable-provider-data-only-layouts',
      severity: 'error',
      from: { path: '^apps/desktop/src/main/providers/workspace-layout\\.mjs$' },
      to: { pathNot: '^apps/desktop/src/main/providers/(claude|codex|opencode)/layout\\.mjs$' },
    },
    {
      name: 'runtime-interface-not-to-provider-adapters',
      severity: 'error',
      from: {
        path: '^packages/runtime/src/',
        // The agent host builds each provider's runtime, so it names the adapters.
        pathNot: '^packages/runtime/src/((claude|codex|opencode)(/|\\.ts$)|host\\.ts$)',
      },
      to: { path: '^packages/runtime/src/(claude|codex|opencode)(/|\\.ts$)' },
    },
    {
      // The app and the standalone agent host reach the runtime package only through the
      // entries its package.json declares.
      name: 'app-reaches-agent-host-through-its-entries',
      severity: 'error',
      from: { path: '^apps/desktop/src/' },
      to: {
        path: '^packages/runtime/',
        pathNot: `^packages/runtime/(${hostEntries})$`,
      },
    },
    ...['claude', 'codex', 'opencode'].map((provider, index, providers) => ({
      name: `${provider}-not-to-other-provider`,
      severity: 'error',
      from: {
        path: `^(apps/desktop/src/main/(providers|connections)/${provider}/|packages/runtime/src/${provider}(/|\\.ts$))`,
      },
      to: {
        path: `^(apps/desktop/src/main/providers/(${others(providers, index)})/|packages/runtime/src/(${others(providers, index)})(/|\\.ts$))`,
      },
    })),
    {
      // Card 608: the engine reaches storage's window, limits, forest, Files, team-graph and search
      // read machinery only through the database module. Types the engine composes from may be named.
      name: 'engine-not-to-storage-read-machinery',
      severity: 'error',
      from: { path: '^apps/desktop/src/main/runtime/' },
      to: {
        path: '^apps/desktop/src/main/db/((window-|limits-|forest-|files-library-|team-profile-graph-|work-search-|past-work-search)[^/]*|fresh-limits-snapshot)\\.ts$',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      // The database layer is `main/db` and `main/database`. Its driver is opened only there, apart
      // from the recovery openers (they must work when the layer cannot open) and the two separate
      // files, the workspace routing lock and the plugin state fence. Today's other importers are in
      // the baseline, so the count can only go down.
      name: 'database-driver-stays-inside',
      severity: 'error',
      from: {
        path: '^apps/desktop/src/',
        pathNot: [
          '^apps/desktop/src/main/(db|database)/',
          '^apps/desktop/src/main/recovery/(copy-check|database-facts|history-reader)\\.ts$',
          '^apps/desktop/src/main/workspace-routing-store\\.ts$',
          '^apps/desktop/src/main/plugins/state/fence\\.ts$',
        ],
      },
      to: { path: '(^|/)node_modules/.*better-sqlite3/' },
    },
    {
      // Session contracts use the named entries; provider evidence, connection rows and workspace
      // lifecycle keep their narrow entries to avoid cycles and loading recovery with sessions.
      // The three composition files build the layer's readers and adapters. Values and types
      // are counted apart; other outside imports must use one of the exact entries above.
      name: 'database-internals-not-imported-by-value',
      severity: 'error',
      from: {
        path: '^apps/desktop/src/',
        pathNot: [
          '^apps/desktop/src/main/(db|database)/',
          '^apps/desktop/src/main/index\\.ts$',
          '^apps/desktop/src/main/runtime-host-composition\\.ts$',
          '^apps/desktop/src/main/runtime/runtime-host\\.ts$',
        ],
      },
      to: {
        path: '^apps/desktop/src/main/(db|database)/',
        pathNot: databaseEntries,
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'database-internals-not-imported-as-types',
      severity: 'error',
      from: {
        path: '^apps/desktop/src/',
        pathNot: [
          '^apps/desktop/src/main/(db|database)/',
          '^apps/desktop/src/main/index\\.ts$',
          '^apps/desktop/src/main/runtime-host-composition\\.ts$',
          '^apps/desktop/src/main/runtime/runtime-host\\.ts$',
        ],
      },
      to: {
        path: '^apps/desktop/src/main/(db|database)/',
        pathNot: databaseTypeEntries,
        dependencyTypes: ['type-only'],
      },
    },
    // The provider layer's folder is reached through its three entries, `providers/index.ts`,
    // `providers/worker-safe.ts` and `providers/provider-table.ts` (the adapters' facts, which an
    // agent's preparation reads on a server too, where the rest of the door is not): every other import of its files from outside is in the
    // baseline, and the count can only go down. Values and types are counted apart.
    ...[
      ['by-value', { dependencyTypesNot: ['type-only'] }],
      ['as-types', { dependencyTypes: ['type-only'] }],
    ].map(([how, kind]) => ({
      name: `provider-internals-not-imported-${how}`,
      severity: 'error',
      from: { path: '^apps/desktop/src/', pathNot: '^apps/desktop/src/main/providers/' },
      to: {
        path: '^apps/desktop/src/main/providers/',
        pathNot: '^apps/desktop/src/main/providers/(index|provider-table|worker-safe)\\.ts$',
        ...kind,
      },
    })),
    // Connections owns each connection's key, sign-in and folder. It is reached through one entry,
    // `connections/index.ts`, and only by the door and composition: every other import of its files
    // from outside is in the baseline, and the count can only go down. The rules stop imports only:
    // a provider that handles a key or sign-in by itself is not seen here.
    {
      name: 'connections-internals-not-imported',
      severity: 'error',
      from: { path: '^apps/desktop/src/', pathNot: '^apps/desktop/src/main/connections/' },
      to: {
        path: '^apps/desktop/src/main/connections/',
        pathNot: '^apps/desktop/src/main/connections/index\\.ts$',
      },
    },
    {
      name: 'connections-entry-only-for-the-door-and-composition',
      severity: 'error',
      from: {
        path: '^apps/desktop/src/',
        pathNot: [
          '^apps/desktop/src/main/connections/',
          '^apps/desktop/src/main/providers/index\\.ts$',
          '^apps/desktop/src/main/runtime-host-composition\\.ts$',
        ],
      },
      to: { path: '^apps/desktop/src/main/connections/index\\.ts$' },
    },
    layer('main-not-to-renderer-or-preload', 'main', 'renderer|preload'),
    layer('preload-not-to-main-or-renderer', 'preload', 'main|renderer'),
    layer('renderer-not-to-main-or-preload', 'renderer', 'main|preload'),
    {
      name: 'renderer-page-not-to-page',
      severity: 'error',
      from: { path: pages },
      to: { path: pages },
    },
    {
      // The baseline keeps OverlayHost → PersonsQueue so every popup has the Waiting on you corner.
      name: 'renderer-small-components-only-use-small-components',
      severity: 'error',
      from: { path: smallComponents },
      to: { path: '^apps/desktop/src/renderer/src/.*\\.vue$', pathNot: smallComponents },
    },
    layer('shared-not-to-app-layers', 'shared', 'main|preload|renderer'),
    // Both machines bind the same portable folder preparation and kept rules; no app lifecycle or
    // windows.
    {
      ...layer('server-not-to-app-layers', 'server', 'main|preload|renderer'),
      to: {
        path: '^apps/desktop/src/(main|preload|renderer)/',
        pathNot: '^apps/desktop/src/main/(prepare-agent|agent-folders|kept-rules)\\.ts$',
      },
    },
    layer('storage-not-to-engine', 'main/(db|database)', 'main/runtime'),
    {
      name: 'packages-not-to-apps-or-plugins',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^(apps|plugins)/' },
    },
    {
      name: 'plugins-not-to-desktop-or-other-plugins',
      severity: 'error',
      from: { path: '^plugins/([^/]+)/' },
      to: { path: '^(apps|plugins)/', pathNot: '^plugins/(?:$1|shared)/' },
    },
    {
      name: 'production-not-to-tests',
      severity: 'error',
      from: { path: '^(apps/desktop|packages/[^/]+|plugins/[^/]+)/src/' },
      to: { path: '(^|/)(test|tests|smoke|fixtures)/|\\.(test|spec)\\.[cm]?[jt]sx?$' },
    },
  ],
  options: {
    doNotFollow: { path: '(^|/)node_modules/' },
    exclude: { path: '(^|/)\\.git/' },
    tsPreCompilationDeps: 'specify',
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx', '.json', '.vue'],
      conditionNames: ['types', 'import', 'node', 'default'],
      exportsFields: ['exports'],
      mainFields: ['types', 'module', 'main'],
    },
  },
}
