import type { InjectedInstructionKind } from '../../shared/instruction-contracts'
import { providerKnowledge, legacyLaunchSettingKeys } from '../providers/index'
import { z } from 'zod'
import type { LaunchSetting, LaunchSettingValue } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { INSTALLED_SKILL_BYTE_LIMIT } from '../../shared/skills-installation'
import type {
  GivenFileKind,
  GivenRecordFile,
  GivenRecordMemory,
  WhatALaunchGave,
} from '../../shared/what-this-agent-was-given'
import { WHOSE_TEXT, type InstructionSpan } from '../../shared/whose-text'
import { BUILT_IN_SKILL_NAMES } from '../../shared/built-in-skills'
import {
  SAVED_METHOD_LEFT_OUT_REASONS,
  SAVED_METHODS_MOST_INDEX_BYTES,
  type SavedMethodsUse,
} from '../../shared/saved-methods'
import type { TextPackUse } from '../../shared/text-pack'
import { isPlainRecord } from '@brobot2/runtime/wire-values'

// ── reading a record back ─────────────────────────────────────────────────────────────────────────

/** Every file kind a record may name — anything else is dropped on the way back in. */
const KNOWN_KINDS: ReadonlySet<string> = new Set<GivenFileKind>([
  'profile-instructions',
  'profile-memory',
  'project-memory',
  'repository-conventions',
  'workspace-instructions',
  'agent-memory',
  'agent-memory-note',
  'agent-memory-topic',
  'read-by-codex',
])
/** What a record read back keeps at most: far above any launch this app makes. */
const BuiltInSkillsRecord = z
  .object({
    version: z.string().min(1).max(80),
    /** Older launches also kept the skill lines they sent; the view leaves them out. */
    reminder: z.string().max(16_384).optional(),
    catalogueRevision: z.number().int().nonnegative().safe().optional(),
    versions: z
      .array(
        z
          .object({
            id: z.string().min(1).max(256),
            versionId: z.string().min(1).max(256),
            version: z.string().min(1).max(80),
            alias: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
            sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
            sha256: z.string().regex(/^[a-f0-9]{64}$/),
            bytes: z.number().int().min(1).max(INSTALLED_SKILL_BYTE_LIMIT),
            requirement: z.enum(['create-agents', 'create-agents-or-coordinator']).nullable(),
            textPackDigest: z
              .string()
              .regex(/^[a-f0-9]{64}$/)
              .optional(),
            textPackVersion: z.string().min(1).max(80).optional(),
            textPackSourceSha256: z
              .string()
              .regex(/^[a-f0-9]{64}$/)
              .optional(),
          })
          .strict()
          .refine((one) =>
            one.textPackDigest === undefined
              ? one.textPackVersion === undefined && one.textPackSourceSha256 === undefined
              : one.textPackVersion !== undefined && one.textPackSourceSha256 !== undefined,
          ),
      )
      .max(64)
      .optional(),
    listed: z
      .array(
        z
          .object({
            name: z.string().min(1).max(100),
            description: z.string().min(1).max(500),
            descriptionMayBeCut: z.literal(false),
            path: z.string().min(1).max(4096),
            scope: z.enum(['plugin', 'user']).nullable(),
          })
          .strict(),
      )
      .max(64),
  })
  .strict()
  .refine((value) => new Set(value.listed.map((one) => one.name)).size === value.listed.length)
  .refine((value) => new Set(value.listed.map((one) => one.path)).size === value.listed.length)
  .refine(
    (value) =>
      value.versions === undefined ||
      (value.versions.length === value.listed.length &&
        new Set(value.versions.map((one) => one.id)).size === value.versions.length &&
        value.versions.every((one, index) => {
          const name = value.listed[index]?.name
          return name === one.alias || name === `brobot:${one.alias}`
        })),
  )
  .transform((record) => {
    const { reminder: _lines, ...view } = record
    void _lines
    return view
  })

/** A launch's use of a text pack, read back as {@link TextPackUse} says it. */
const TextPackUseRecord: z.ZodType<TextPackUse> = z
  .object({
    folder: z.string().min(1).max(4096),
    refused: z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('not-absolute') }).strict(),
        z.object({ kind: z.literal('unreadable') }).strict(),
        z.object({ kind: z.literal('core-missing') }).strict(),
        z
          .object({
            kind: z.literal('core-block-missing'),
            block: z.enum(['core', 'coordinator']),
          })
          .strict(),
        z.object({ kind: z.literal('turn-line-missing') }).strict(),
        z
          .object({ kind: z.literal('turn-line-without'), skill: z.enum(BUILT_IN_SKILL_NAMES) })
          .strict(),
        z
          .object({ kind: z.literal('skill-missing'), skill: z.enum(BUILT_IN_SKILL_NAMES) })
          .strict(),
        z.object({ kind: z.literal('skill-rules') }).strict(),
        z.object({ kind: z.literal('too-large'), file: z.string().min(1).max(200) }).strict(),
      ])
      .nullable(),
  })
  .strict()

/** {@link SavedMethodsUse} as a launch's row keeps it. */
const SavedMethodsUseRecord: z.ZodType<SavedMethodsUse> = z.discriminatedUnion('given', [
  z.object({ given: z.literal('none') }).strict(),
  z
    .object({
      given: z.literal('index'),
      folder: z.string().min(1).max(4096),
      methods: z.number().int().nonnegative(),
      leftOut: z.number().int().nonnegative(),
      leftOutReasons: z
        .partialRecord(z.enum(SAVED_METHOD_LEFT_OUT_REASONS), z.number().int().nonnegative())
        .optional(),
      bytes: z.number().int().nonnegative(),
      index: z.string().max(SAVED_METHODS_MOST_INDEX_BYTES),
      readAt: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      given: z.literal('refused'),
      refusal: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('too-large'), bytes: z.number().int().nonnegative() }).strict(),
        z
          .object({
            kind: z.literal('a-link'),
            what: z.enum(['the-folder', 'the-index', 'a-method']),
          })
          .strict(),
        z
          .object({ kind: z.literal('not-a-file'), what: z.enum(['the-folder', 'the-index']) })
          .strict(),
        z.object({ kind: z.literal('index-file-too-large') }).strict(),
        z.object({ kind: z.literal('unreadable') }).strict(),
      ]),
      readAt: z.number().int().nonnegative(),
    })
    .strict(),
])

const MOST_FILES_KEPT = 200
const MOST_MEMORY_KEPT = 1_000
const MOST_SECTIONS_KEPT = 50
const MOST_TEXT_KEPT = 1024 * 1024
const MOST_SETTINGS_KEPT = 40
const MOST_SETTING_ITEMS_KEPT = 200

const LAUNCH_SETTING_KEYS: ReadonlySet<string> = new Set([
  ...legacyLaunchSettingKeys,
  'approval',
  'tools-off',
  'tools-left-on',
])

const isString = (value: unknown): value is string => typeof value === 'string'
const isText = (value: unknown): value is string =>
  isString(value) && value.length <= MOST_TEXT_KEPT
const isKnownKind = (value: unknown): value is GivenFileKind =>
  isString(value) && KNOWN_KINDS.has(value)
const WHOSE: ReadonlySet<string> = new Set(WHOSE_TEXT)

/** A stored setting's value, kept only when it is one this module writes. */
function aSettingValue(value: unknown): LaunchSettingValue | undefined {
  if (value === null || typeof value === 'boolean' || isText(value)) return value
  if (!Array.isArray(value) || value.length > MOST_SETTING_ITEMS_KEPT) return undefined
  return value.every(isText) ? value : undefined
}

/** Stored settings, each kept only when it is one. */
function settingsIn(value: unknown, provider?: Provider): LaunchSetting<string>[] {
  const given = provider === undefined ? undefined : providerKnowledge[provider].instructions.given
  const declared = given?.launchSettingKeys?.() ?? []
  if (!Array.isArray(value)) return []
  return value.slice(0, MOST_SETTINGS_KEPT).flatMap((one: unknown): LaunchSetting<string>[] => {
    if (
      !isPlainRecord(one) ||
      !isString(one['key']) ||
      (!LAUNCH_SETTING_KEYS.has(one['key']) && !declared.includes(one['key']))
    )
      return []
    const kept = aSettingValue(one['value'])
    return kept === undefined ? [] : [{ key: one['key'], value: kept }]
  })
}

/** A stored span, kept only when it is one. */
function spansIn(value: unknown): InstructionSpan[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, MOST_SECTIONS_KEPT).flatMap((one: unknown): InstructionSpan[] => {
    if (!isPlainRecord(one)) return []
    const { whose, heading, start, end } = one
    if (!isString(whose) || !WHOSE.has(whose)) return []
    if (typeof start !== 'number' || typeof end !== 'number' || start < 0 || end < start) return []
    if (heading !== null && !isString(heading)) return []
    return [{ whose: whose as InstructionSpan['whose'], heading, start, end }]
  })
}

/**
 * **A stored record, read back defensively** — a ledger can be edited by hand, or written by a
 * newer build, so a field that is not what this module writes is dropped rather than trusted, and
 * every list and text is bounded. `null` when the record is not one.
 */
export function aLaunchRecordIn(stored: unknown, provider?: Provider): WhatALaunchGave | null {
  if (!isPlainRecord(stored)) return null
  const placement = stored['placement']
  if (placement !== 'system-prompt' && placement !== 'first-message') return null
  const builtBy = stored['build']
  const build =
    isPlainRecord(builtBy) && isString(builtBy['id']) && isString(builtBy['commit'])
      ? { id: builtBy['id'], commit: builtBy['commit'] }
      : null
  const profile = stored['profileFile']
  const profileFile =
    isPlainRecord(profile) && isString(profile['path']) && isText(profile['text'])
      ? {
          path: profile['path'],
          text: profile['text'],
          sections: spansIn(profile['sections']),
          refused: isString(profile['refused']) ? profile['refused'] : null,
          ...(isText(profile['heading']) ? { heading: profile['heading'] } : {}),
        }
      : null
  const conversation = stored['thisConversation']
  const thisConversation =
    isPlainRecord(conversation) && isText(conversation['text'])
      ? {
          text: conversation['text'],
          sections: spansIn(conversation['sections']),
          ...(isText(conversation['heading']) ? { heading: conversation['heading'] } : {}),
        }
      : null
  const files = Array.isArray(stored['files'])
    ? stored['files'].slice(0, MOST_FILES_KEPT).flatMap((one: unknown): GivenRecordFile[] => {
        if (!isPlainRecord(one) || !isString(one['path']) || !isKnownKind(one['kind'])) return []
        return [
          {
            path: one['path'],
            kind: one['kind'],
            bytes: typeof one['bytes'] === 'number' ? one['bytes'] : 0,
            text: isText(one['text']) ? one['text'] : null,
            truncated: one['truncated'] === true,
            ...(isText(one['heading']) ? { heading: one['heading'] } : {}),
          },
        ]
      })
    : []
  const memory = Array.isArray(stored['memory'])
    ? stored['memory'].slice(0, MOST_MEMORY_KEPT).flatMap((one: unknown): GivenRecordMemory[] =>
        isPlainRecord(one) && isString(one['path']) && isKnownKind(one['kind'])
          ? [
              {
                path: one['path'],
                kind: one['kind'] as InjectedInstructionKind,
                bytes: typeof one['bytes'] === 'number' ? one['bytes'] : 0,
                text: isText(one['text']) ? one['text'] : null,
              },
            ]
          : [],
      )
    : []
  const tools = stored['tools']
  const builtInSkills = BuiltInSkillsRecord.safeParse(stored['builtInSkills'])
  const textPack = TextPackUseRecord.safeParse(stored['textPack'])
  const savedMethods = SavedMethodsUseRecord.safeParse(stored['savedMethods'])
  return {
    ...(builtInSkills.success ? { builtInSkills: builtInSkills.data } : {}),
    ...(textPack.success ? { textPack: textPack.data } : {}),
    ...(savedMethods.success ? { savedMethods: savedMethods.data } : {}),
    build,
    placement,
    profileFile,
    ownInstructionsVersion:
      typeof stored['ownInstructionsVersion'] === 'number'
        ? stored['ownInstructionsVersion']
        : null,
    ownNotesVersion:
      typeof stored['ownNotesVersion'] === 'number' &&
      Number.isSafeInteger(stored['ownNotesVersion']) &&
      stored['ownNotesVersion'] >= 0
        ? stored['ownNotesVersion']
        : null,
    thisConversation,
    files,
    memory,
    tools:
      isPlainRecord(tools) && isString(tools['server']) && isString(tools['sha256'])
        ? {
            server: tools['server'],
            count: typeof tools['count'] === 'number' ? tools['count'] : 0,
            sha256: tools['sha256'],
            ...(isText(tools['instructions']) ? { instructions: tools['instructions'] } : {}),
          }
        : { server: '', count: 0, sha256: '' },
    ...(Array.isArray(stored['settings'])
      ? { settings: settingsIn(stored['settings'], provider) }
      : {}),
  }
}
