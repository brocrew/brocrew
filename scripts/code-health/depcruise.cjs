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
        // The server program's one composition file names its providers.
        pathNot:
          '^apps/desktop/src/(main/(providers/(index\\.ts$|provider-table\\.ts$|worker-safe\\.ts$|workspace-layout\\.mjs$|claude/|codex/)|connections/(claude|codex)/)|server/main\\.ts$)',
      },
      to: {
        path: '^(apps/desktop/src/main/providers/(claude|codex)/|packages/runtime/src/(claude|codex)(/|\\.ts$))',
      },
    },
    {
      name: 'portable-provider-data-only-layouts',
      severity: 'error',
      from: { path: '^apps/desktop/src/main/providers/workspace-layout\\.mjs$' },
      to: { pathNot: '^apps/desktop/src/main/providers/(claude|codex)/layout\\.mjs$' },
    },
    {
      name: 'runtime-interface-not-to-provider-adapters',
      severity: 'error',
      from: {
        path: '^packages/runtime/src/',
        // The agent host builds each provider's runtime, so it names both adapters.
        pathNot: '^packages/runtime/src/((claude|codex)(/|\\.ts$)|host\\.ts$)',
      },
      to: { path: '^packages/runtime/src/(claude|codex)(/|\\.ts$)' },
    },
    {
      // The app, the server program included, reaches the agent host's package only through the
      // entries its package.json declares.
      name: 'app-reaches-agent-host-through-its-entries',
      severity: 'error',
      from: { path: '^apps/desktop/src/' },
      to: {
        path: '^packages/runtime/',
        pathNot: `^packages/runtime/(${hostEntries})$`,
      },
    },
    ...['claude', 'codex'].map((provider, index, providers) => ({
      name: `${provider}-not-to-other-provider`,
      severity: 'error',
      from: {
        path: `^(apps/desktop/src/main/(providers|connections)/${provider}/|packages/runtime/src/${provider}(/|\\.ts$))`,
      },
      to: {
        path: `^(apps/desktop/src/main/providers/${providers[1 - index]}/|packages/runtime/src/${providers[1 - index]}(/|\\.ts$))`,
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
      // Outside code reaches the layer through its entry, `db/session-store.ts`: every other import
      // of the layer's files from outside is in the baseline, and the count can only go down. The
      // three files that wire the app (its start-up, the composition file and the runtime host)
      // build the layer's readers and adapters, so they may name them. Values and types are
      // counted apart.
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
        pathNot: '^apps/desktop/src/main/db/session-store\\.ts$',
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
        pathNot: '^apps/desktop/src/main/db/session-store\\.ts$',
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
    layer('shared-not-to-app-layers', 'shared', 'main|preload|renderer'),
    // Both machines bind the same portable folder preparation; no app lifecycle or windows.
    {
      ...layer('server-not-to-app-layers', 'server', 'main|preload|renderer'),
      to: {
        path: '^apps/desktop/src/(main|preload|renderer)/',
        pathNot: '^apps/desktop/src/main/(prepare-agent|agent-folders)\\.ts$',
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
