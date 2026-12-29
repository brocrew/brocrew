/**
 * What BroCrew keeps in its data folder: each entry's name, what it is and what it is for, and the
 * names its interrupted writes leave. Read by the reset script; workspace deletion takes the exports
 * folder's name from here.
 */

/** What an entry is for, in the report. */
export const LEDGER = 'ledger'
export const WORKSPACE = 'workspace'
export const EXPORTS = 'exports'
export const RESOURCES = 'resources'
export const HOMES = 'provider homes'
export const GATE = 'one-host gate'
export const OTHER = 'other'
export const PASTED = 'pasted images'
export const DRAFTS = 'unsent drafts'
export const UPDATES = 'updates'
export const WORKSPACES = 'workspaces'
export const USAGE = 'usage readings'
export const RECOVERY = 'recovery copies'

export const MANIFEST = Object.freeze([
  { name: 'skills', expect: 'dir', why: WORKSPACE, source: 'main/skills/shared-library.ts' },
  { name: 'skills-off', expect: 'dir', why: WORKSPACE, source: 'main/skills/shared-library.ts' },
  {
    name: 'skills-conversion.json',
    expect: 'file',
    why: WORKSPACE,
    source: 'main/skills/shared-library.ts',
  },
  { name: 'active-theme.json', expect: 'file', why: WORKSPACE, source: 'main/themes/state.ts' },
  { name: 'dock-label.json', expect: 'file', why: WORKSPACE, source: 'main/dock-label.ts' },
  {
    name: 'transcript-retention.json',
    expect: 'file',
    why: WORKSPACE,
    source: 'main/transcript-retention.ts',
  },
  { name: 'themes', expect: 'dir', why: WORKSPACE, source: 'main/themes/state.ts' },
  { name: 'test-start', expect: 'dir', why: WORKSPACE, source: 'main/test-start.ts' },
  { name: 'tmp', expect: 'dir', why: WORKSPACE, source: 'main/temp-files/folder.ts' },
  { name: 'dictation', expect: 'dir', why: WORKSPACE, source: 'main/dictation/service.ts' },
  { name: 'logging.json', expect: 'file', why: WORKSPACE, source: 'main/logging/log.ts' },
  {
    name: 'pause.json',
    expect: 'file',
    why: WORKSPACE,
    source: 'main/update-settings.ts (pauseKeptIn)',
  },
  {
    name: 'assistant.json',
    expect: 'file',
    why: WORKSPACE,
    source: 'main/update-settings.ts (assistantKeptIn)',
  },
  {
    name: 'left-on-servers.json',
    expect: 'file',
    why: WORKSPACE,
    source: 'main/update-settings.ts (leftOnServersKeptIn)',
  },
  { name: 'speaking.json', expect: 'file', why: WORKSPACE, source: 'main/voice/start.ts' },
  { name: 'logs', expect: 'dir', why: WORKSPACE, source: 'main/logging/log.ts' },
  { name: 'brobot2.sqlite', expect: 'file', why: LEDGER, source: 'main/index.ts:218' },
  { name: 'brobot2.sqlite-wal', expect: 'file', why: LEDGER, source: 'main/db/connection.ts:19' },
  { name: 'brobot2.sqlite-shm', expect: 'file', why: LEDGER, source: 'main/db/connection.ts:19' },
  { name: 'brobot2.sqlite-journal', expect: 'file', why: LEDGER, source: "SQLite's, not BroBot's" },
  {
    name: 'brobot-workspace',
    expect: 'dir',
    why: WORKSPACE,
    source: 'main/runtime/workspace.ts:45',
  },
  {
    name: 'resources',
    expect: 'dir',
    why: RESOURCES,
    source: 'main/resources/resources.ts (resourcesRoot)',
  },
  {
    name: 'drafts.json',
    expect: 'file',
    why: DRAFTS,
    source: 'main/database/sqlite/workspace/side-file-import.ts (SIDE_FILES_BEFORE_0_2_18)',
  },
  // The conversations a person archived, named by their rows in the ledger it goes with.
  {
    name: 'archived.json',
    expect: 'file',
    why: LEDGER,
    source: 'main/database/sqlite/workspace/side-file-import.ts (SIDE_FILES_BEFORE_0_2_18)',
  },
  { name: 'exports', expect: 'dir', why: EXPORTS, source: 'main/index.ts:415' },
  { name: 'worker-output', expect: 'dir', why: WORKSPACE, source: 'main/storage/engine.ts' },
  {
    name: 'provider-homes',
    expect: 'dir',
    why: HOMES,
    source: 'main/profiles.ts:54',
  },
  { name: 'one-host.sock', expect: 'unlink', why: GATE, source: 'main/one-host-gate.ts:127' },
  {
    name: 'update-settings.json',
    expect: 'file',
    why: UPDATES,
    source: 'main/update-settings.ts (updateSettingsOf)',
  },
  { name: 'updates', expect: 'dir', why: UPDATES, source: 'main/updates-in-the-app.ts (guide)' },
  {
    name: 'sign-in-changes.json',
    expect: 'file',
    why: LEDGER,
    source: 'main/database/sqlite/workspace/side-file-import.ts (SIDE_FILES_BEFORE_0_2_18)',
  },
  {
    name: 'schedule-attempts.json',
    expect: 'file',
    why: LEDGER,
    source: 'main/database/sqlite/workspace/side-file-import.ts (SIDE_FILES_BEFORE_0_2_18)',
  },
  {
    name: 'profile-execution.json',
    expect: 'file',
    why: LEDGER,
    source: 'main/database/sqlite/workspace/side-file-import.ts (SIDE_FILES_BEFORE_0_2_18)',
  },
  {
    name: 'api-keys.json',
    expect: 'file',
    why: LEDGER,
    source: 'main/connections/secrets.ts (API_KEYS_FILE)',
  },
  {
    name: 'turns-the-app-cut.json',
    expect: 'file',
    why: LEDGER,
    source: 'main/database/sqlite/workspace/side-file-import.ts (SIDE_FILES_BEFORE_0_2_18)',
  },
  {
    name: 'workspace.json',
    expect: 'file',
    why: WORKSPACES,
    source: 'main/workspaces.ts (nameWorkspace)',
  },
  {
    name: 'workspaces.json',
    expect: 'file',
    why: WORKSPACES,
    source: 'main/workspaces.ts (workspaceListFile)',
  },
  {
    name: 'provider-usage.json',
    expect: 'file',
    why: USAGE,
    source: 'main/database/sqlite/workspace/side-file-import.ts (SIDE_FILES_BEFORE_0_2_18)',
  },
  {
    name: 'provider-accounts.json',
    expect: 'file',
    why: USAGE,
    source: 'main/provider-accounts-file.ts (providerAccountsFile)',
  },
  {
    name: 'backups',
    expect: 'dir',
    why: RECOVERY,
    source: 'main/recovery/layout.ts (BACKUPS_DIRNAME)',
  },
  {
    name: 'recovery',
    expect: 'dir',
    why: RECOVERY,
    source: 'main/recovery/layout.ts (RECOVERY_DIRNAME)',
  },
])

export const DRAFTS_PART = /^drafts\.json\.[0-9a-f]{12}\.part$/

export const UPDATE_SETTINGS_PART = /^update-settings\.json\.(?:\d+|[0-9a-f]{12})\.tmp$/

export const WORKSPACES_PART = /^workspaces?\.json\.(?:\d+|[0-9a-f]{12})\.tmp$/

/** The exports folder's name, so the string is spelled once. */
export const EXPORTS_DIRNAME = 'exports'
