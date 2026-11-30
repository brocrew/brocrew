import { createHash, randomBytes } from 'node:crypto'
import path from 'node:path'
import { BridgeNotRunning, BridgeUnavailable, type Bridge, type BridgeGroup } from '../bridge.js'
import type { WhatsAppConfig } from '../config.js'
import { LocalFileGuardError, openGuardedFile } from '../localFileGuard.js'
import type { SendPolicy } from '../policy.js'
import { createRefusal, type RefusalCode } from '../refusals.js'
import type { SettingsStore } from '../settings.js'
import { currentRequestSignal } from '../shared/requestSignal.js'
import { PublicToolError, type ToolHandler, type ToolResult } from '../shared/toolServer.js'
import { jsonSchemaOf, parseArgs, type PropSpec, type ToolSpec } from './schema.js'

/** What begins every message an agent sends while the 🤖 option is on. */
export const MARK = '🤖'
const FILE_BYTES = 100 * 1024 * 1024
const CHAT = /^[0-9A-Za-z._:-]{1,64}@(?:s\.whatsapp\.net|g\.us|lid)$/
const MESSAGE = /^[0-9A-Za-z_-]{5,64}$/

const limit: PropSpec = {
  type: 'number',
  integer: true,
  min: 1,
  max: 100,
  description: 'How many to return (default 20, at most 100).',
}
const page: PropSpec = {
  type: 'number',
  integer: true,
  min: 0,
  max: 1000,
  description: 'Which page, from 0.',
}
const chat: PropSpec = {
  type: 'string',
  maxLength: 80,
  pattern: CHAT,
  description: 'The chat id, from list_chats.',
}

interface ChatRow {
  jid: string
  name: string
  group: boolean
  lastTime: number
  lastText: string
  lastFromMe: boolean
}
interface MessageRow {
  id: string
  chat: string
  chatName: string
  time: number
  sender: string
  senderName: string
  fromMe: boolean
  text: string
  media?: string
  fileName?: string
  sentByAgent?: boolean
}

const when = (seconds: number): string | null =>
  seconds > 0 ? new Date(seconds * 1000).toISOString() : null
const json = (value: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
})

function shownMessage(row: MessageRow) {
  return {
    id: row.id,
    chat: row.chat,
    chatName: row.chatName,
    time: when(row.time),
    from: row.fromMe
      ? row.sentByAgent
        ? 'Me (via an agent)'
        : 'Me'
      : row.senderName || row.sender.split('@')[0],
    text: row.text,
    ...(row.media ? { media: row.media } : {}),
    ...(row.fileName ? { file: row.fileName } : {}),
  }
}

function seconds(value: unknown, key: string): number {
  if (value === undefined) return 0
  const ms = Date.parse(value as string)
  if (!Number.isFinite(ms) || ms <= 0)
    throw new PublicToolError(`invalid arguments: "${key}" has the wrong format`)
  return Math.floor(ms / 1000)
}

const fold = (name: string): string => name.normalize('NFKC').trim().toLowerCase()

/** The bridge's answer codes that are one of the agent's fixed refusals. */
const BRIDGE_REFUSALS: Readonly<Record<string, RefusalCode>> = Object.freeze({
  not_connected: 'not-linked',
  busy: 'busy',
})
const MEDIA_REFUSALS: Readonly<Record<string, RefusalCode>> = Object.freeze({
  ...BRIDGE_REFUSALS,
  not_found: 'no-media',
  no_media: 'no-media',
  too_large: 'no-media',
  unsupported_media_type: 'no-media',
})
const SEND_REFUSALS: Readonly<Record<string, RefusalCode>> = Object.freeze({
  ...BRIDGE_REFUSALS,
  unknown_group: 'cannot-write',
  rate_limited: 'too-many',
  unsupported_media_type: 'file-type',
  outside: 'file',
  not_found: 'file',
})
const refusalIn = (map: Readonly<Record<string, RefusalCode>>, body: unknown) => {
  const code = String((body as { error?: unknown } | null)?.error ?? '')
  return { code, refusal: Object.hasOwn(map, code) ? map[code] : undefined }
}

export interface ToolDeps {
  config: WhatsAppConfig
  bridge: Bridge
  settings: SettingsStore
  policy: SendPolicy
}

export function createWhatsAppTools(deps: ToolDeps): ToolHandler[] {
  const { bridge, settings, config } = deps
  const refuse = createRefusal(config.files)

  const unlinked = () => ['unlinked', 'pairing'].includes(bridge.status().state)
  // The bridge answers not_connected, or can't be reached, while it reconnects or restarts too;
  // only its status says the phone is unlinked.
  const truly = (refusal: RefusalCode | undefined) =>
    refusal === 'not-linked' && !unlinked() ? 'busy' : refusal

  async function ask(
    route: string,
    body: unknown,
    options: { signal?: AbortSignal; timeoutMs?: number },
    known = BRIDGE_REFUSALS,
  ): Promise<unknown> {
    const reply = await bridge.call(route, body, options).catch((error: unknown) => {
      throw error instanceof BridgeUnavailable ? refuse(unlinked() ? 'not-linked' : 'busy') : error
    })
    if (reply.status === 200) return reply.body
    const refusal = truly(refusalIn(known, reply.body).refusal)
    if (refusal) throw refuse(refusal)
    throw new Error(JSON.stringify(reply))
  }

  function access(mode: 'read' | 'contacts' | 'write', chat?: string) {
    const { read, writable } = settings.get()
    if (
      mode !== 'write' &&
      !read &&
      (mode === 'contacts' ||
        (chat === undefined ? writable.length === 0 : !writable.includes(chat)))
    )
      throw refuse('read-off')
    if (unlinked()) throw refuse('not-linked')
    // Until the bridge has read the groups since it linked, a ticked group is unknown, not missing.
    // Reads don't need the group list.
    if (mode === 'write' && !bridge.groupsRead()) throw refuse('busy')
    return {
      groups: bridge.groups().filter((group) => writable.includes(group.jid)),
      ...(read ? {} : { chats: writable }),
    }
  }

  function groupNamed(asked: string): BridgeGroup {
    const { groups } = access('write')
    if (asked.endsWith('@g.us')) {
      const found = groups.find((group) => group.jid === asked)
      if (!found) throw refuse('cannot-write')
      return found
    }
    const matches = groups.filter((group) => fold(group.name) === fold(asked))
    if (matches.length === 0) throw refuse('cannot-write')
    if (matches.length > 1) throw refuse('two-groups')
    return matches[0]
  }

  async function attachment(file: string) {
    let guarded
    try {
      guarded = openGuardedFile(file, { roots: [config.files], maxBytes: FILE_BYTES })
    } catch (error) {
      if (error instanceof LocalFileGuardError) throw refuse('file')
      throw error
    }
    try {
      const hash = createHash('sha256')
      for await (const chunk of guarded.stream()) hash.update(chunk as Buffer)
      return {
        path: guarded.realPath,
        name: guarded.name,
        size: guarded.size,
        sha256: hash.digest('hex'),
      }
    } finally {
      guarded.close()
    }
  }

  const tools: Array<{ spec: ToolSpec; run: ToolHandler['execute'] }> = [
    {
      spec: {
        name: 'list_chats',
        description: 'Chats, newest first. Filter by name; paged.',
        props: {
          query: {
            type: 'string',
            maxLength: 200,
            description: 'Part of a chat name or number.',
          },
          limit,
          page,
        },
      },
      async run(a, signal) {
        const { chats } = access('read')
        const body = (await ask('/chats', { ...a, chats }, { signal })) as {
          chats?: ChatRow[]
        }
        return json({
          chats: (body.chats ?? []).map((row) => ({
            id: row.jid,
            name: row.name,
            group: row.group,
            lastMessage: when(row.lastTime),
            ...(row.lastText ? { lastText: row.lastText, lastFromMe: row.lastFromMe } : {}),
          })),
        })
      },
    },
    {
      spec: {
        name: 'read_messages',
        description: 'Messages of one chat, newest first. Before/after a date; paged.',
        props: {
          chat,
          before: {
            type: 'string',
            maxLength: 40,
            description: 'Only messages before this date (ISO 8601).',
          },
          after: {
            type: 'string',
            maxLength: 40,
            description: 'Only messages after this date (ISO 8601).',
          },
          limit,
          page,
        },
        required: ['chat'],
      },
      async run(a, signal) {
        access('read', a.chat as string)
        const body = (await ask(
          '/messages',
          {
            chat: a.chat,
            before: seconds(a.before, 'before'),
            after: seconds(a.after, 'after'),
            ...(a.limit === undefined ? {} : { limit: a.limit }),
            ...(a.page === undefined ? {} : { page: a.page }),
          },
          { signal },
        )) as { messages?: MessageRow[] }
        return json({ messages: (body.messages ?? []).map(shownMessage) })
      },
    },
    {
      spec: {
        name: 'search_messages',
        description: 'Words in all chats or one chat.',
        props: {
          query: {
            type: 'string',
            minLength: 1,
            maxLength: 200,
            description: 'The words to find.',
          },
          chat: { ...chat, description: 'Only this chat, by its id from list_chats.' },
          limit,
          page,
        },
        required: ['query'],
      },
      async run(a, signal) {
        const { chats } = access('read', a.chat as string | undefined)
        const body = (await ask('/messages', { ...a, chats }, { signal })) as {
          messages?: MessageRow[]
        }
        return json({ messages: (body.messages ?? []).map(shownMessage) })
      },
    },
    {
      spec: {
        name: 'search_contacts',
        description: 'Contacts by name or number.',
        props: {
          query: {
            type: 'string',
            minLength: 1,
            maxLength: 200,
            description: 'Part of a name or number.',
          },
        },
        required: ['query'],
      },
      async run(a, signal) {
        access('contacts')
        const body = (await ask('/contacts', { query: a.query }, { signal })) as {
          contacts?: Array<{ jid: string; name: string }>
        }
        return json({
          contacts: (body.contacts ?? []).map((row) => ({ id: row.jid, name: row.name })),
        })
      },
    },
    {
      spec: {
        name: 'get_media',
        description:
          "The image or PDF of one message. The image comes back inline; the file is saved in the plugin's downloads folder.",
        props: {
          chat,
          message: {
            type: 'string',
            maxLength: 64,
            pattern: MESSAGE,
            description: 'The message id, from read_messages or search_messages.',
          },
        },
        required: ['chat', 'message'],
      },
      async run(a) {
        access('read', a.chat as string)
        const out = path.join(
          config.downloads,
          `${randomBytes(8).toString('hex')}_${a.message as string}.jpg`,
        )
        const body = (await ask(
          '/media',
          { id: a.message, chat: a.chat, out },
          { signal: currentRequestSignal(), timeoutMs: 70_000 },
          MEDIA_REFUSALS,
        )) as { kind?: string; mime?: string; size?: number; path?: string; preview?: string }
        if (
          typeof body.path !== 'string' ||
          path.dirname(body.path) !== config.downloads ||
          (body.kind !== 'image' && body.kind !== 'pdf')
        )
          throw new Error('unavailable')
        return {
          content: [
            ...(body.kind === 'image' && body.preview
              ? [{ type: 'image' as const, data: body.preview, mimeType: 'image/jpeg' }]
              : []),
            {
              type: 'text',
              text: JSON.stringify({
                saved: body.path,
                kind: body.kind,
                type: body.mime,
                bytes: body.size,
              }),
            },
          ],
        }
      },
    },
    {
      spec: {
        name: 'list_groups',
        description:
          'The groups whose "Can write" is on: their names and ids. Works even when reading is off.',
        props: {},
      },
      async run() {
        const { groups } = access('write')
        return json({ groups: groups.map((group) => ({ id: group.jid, name: group.name })) })
      },
    },
    {
      spec: {
        name: 'send_to_group',
        description: `Text, and optionally one file, to a group whose "Can write" is on. The file must be in ${config.files}, up to 100 MB.`,
        props: {
          group: {
            type: 'string',
            minLength: 1,
            maxLength: 200,
            description: 'The group, by its name or id from list_groups.',
          },
          text: {
            type: 'string',
            maxLength: 20_000,
            description: 'The message, or the caption of the file.',
          },
          file: {
            type: 'string',
            maxLength: 1000,
            description: `Absolute path of one file in ${config.files}.`,
          },
        },
        required: ['group'],
      },
      async run(a) {
        const text = (a.text as string | undefined) ?? ''
        const file = a.file as string | undefined
        if (file === undefined && text.trim() === '')
          throw new PublicToolError('invalid arguments: "text" is required')
        const group = groupNamed(a.group as string)
        const attached = file === undefined ? undefined : await attachment(file)
        // File preparation can outlast a change to the selected group's permission.
        groupNamed(group.jid)
        const reservation = deps.policy.reserve(group.jid, text, attached?.sha256)
        if (!reservation.ok) throw refuse(reservation.why)
        const sent = settings.get().prefix ? (text.trim() === '' ? MARK : `${MARK} ${text}`) : text
        const reply = await bridge
          .call(
            '/send',
            {
              group: group.jid,
              text: sent,
              ...(attached
                ? { file: { path: attached.path, name: attached.name, size: attached.size } }
                : {}),
            },
            { signal: currentRequestSignal(), timeoutMs: attached ? 115_000 : 30_000 },
          )
          .catch((error: unknown) => {
            // Only a send no bridge program was running to take certainly didn't go out; one that
            // failed on its way may have, so it keeps counting.
            if (!(error instanceof BridgeNotRunning)) throw error
            reservation.release()
            throw refuse(unlinked() ? 'not-linked' : 'busy')
          })
        if (reply.status === 200)
          return json({
            sent: true,
            group: group.name,
            ...(attached ? { file: attached.name } : {}),
          })
        const { code, refusal: said } = refusalIn(SEND_REFUSALS, reply.body)
        const refusal = truly(said)
        if (code === 'caption_failed') {
          const partial = reply.body as { cause: string }
          return {
            isError: true,
            ...json({
              audioSent: true,
              captionSent: false,
              error: partial.cause,
              group: group.name,
              ...(attached ? { file: attached.name } : {}),
            }),
          }
        }
        // A send that failed on the way may still have gone out, so it keeps counting.
        if (code !== 'send_failed') reservation.release()
        if (refusal) throw refuse(refusal)
        throw new Error(JSON.stringify(reply))
      },
    },
  ]

  return tools.map(({ spec, run }) => ({
    definition: { name: spec.name, description: spec.description, inputSchema: jsonSchemaOf(spec) },
    execute: (raw, signal) => run(parseArgs(spec, raw), signal),
  }))
}
