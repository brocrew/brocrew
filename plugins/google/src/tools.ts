import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { PublicToolError } from '../../shared/tool-dispatch.js'
import type { GoogleConfig } from './config.js'
import { drive, EXPORTS, type ExportName } from './drive.js'
import type { Cap } from './accounts.js'
import { gmail } from './gmail.js'
import type { Endpoints, Google } from './google.js'
import { typeOfName, type Attachment } from './mime.js'
import { definitionOf, parseArgs, type Prop, type ToolSpec } from './schema.js'
import type { ToolHandler, ToolResult } from './toolServer.js'

/** Gmail's own limit for one message. */
const ATTACH_BYTES = 25 * 1024 * 1024
/** What the person must have allowed at Google for each tool: any one of these. */
const CAP_OF: Record<string, Cap[]> = {
  gmail_search: ['gmail-read'],
  gmail_read: ['gmail-read'],
  gmail_labels: ['gmail-read'],
  gmail_download_attachment: ['gmail-read'],
  // Google lets the draft scope list and open drafts.
  gmail_list_drafts: ['gmail-read', 'gmail-drafts'],
  gmail_create_draft: ['gmail-drafts'],
  gmail_update_draft: ['gmail-drafts'],
  gmail_delete_draft: ['gmail-drafts'],
  // The file scope lets the plugin read what it saved, so reading takes either.
  drive_search: ['drive-read', 'drive-save'],
  drive_list: ['drive-read', 'drive-save'],
  drive_get_file: ['drive-read', 'drive-save'],
  drive_download: ['drive-read', 'drive-save'],
  drive_save_file: ['drive-save'],
  drive_create_folder: ['drive-save'],
}

const json = (value: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
})

const account: Prop = {
  type: 'string',
  maxLength: 320,
  description: 'The Google account, by email. Optional when only one is linked.',
}
const limit: Prop = {
  type: 'number',
  integer: true,
  min: 1,
  description: 'How many to return (default 10).',
}
const page: Prop = {
  type: 'string',
  maxLength: 2000,
  description: 'nextPage from the previous answer.',
}
const id = (what: string): Prop => ({
  type: 'string',
  minLength: 1,
  maxLength: 1000,
  description: what,
})
const people = (what: string): Prop => ({
  type: 'array',
  maxItems: 50,
  item: { maxLength: 320 },
  description: what,
})

export interface ToolDeps {
  config: GoogleConfig
  google: Google
  endpoints: Endpoints
}

export function createGoogleTools(deps: ToolDeps): ToolHandler[] {
  const { config, google, endpoints } = deps
  const fileError = (error: unknown): PublicToolError => {
    if (error instanceof PublicToolError) return error
    const code = (error as NodeJS.ErrnoException).code
    return new PublicToolError(
      code === 'ENOENT' ? 'File not found.' : `Cannot read this file (${code}).`,
    )
  }
  /** The size of a file the agent names by its absolute path, checked before it is read. */
  function sizeOf(file: string, max = Infinity): number {
    if (!path.isAbsolute(file)) throw new PublicToolError('Give the absolute path of the file.')
    try {
      const stat = fs.statSync(file)
      if (!stat.isFile()) throw new PublicToolError('This is not a file.')
      fs.accessSync(file, fs.constants.R_OK)
      if (stat.size > max)
        throw new PublicToolError(`This file is too big: the limit is ${max / 1024 / 1024} MB.`)
      return stat.size
    } catch (error) {
      throw fileError(error)
    }
  }
  function readFileAt(file: string): Attachment {
    try {
      const name = path.basename(file)
      return { name, type: typeOfName(name), bytes: fs.readFileSync(file) }
    } catch (error) {
      throw fileError(error)
    }
  }
  function attachments(files: string[] | undefined): Attachment[] {
    const named = files ?? []
    // The total is known before any file is read into memory.
    if (named.reduce((sum, one) => sum + sizeOf(one, ATTACH_BYTES), 0) > ATTACH_BYTES)
      throw new PublicToolError("The attachments are too big: Gmail's limit is 25 MB in all.")
    return named.map(readFileAt)
  }
  /** A new file in downloads, removed again if writing it fails. A name already taken is refused. */
  async function save(name: string, contents: Readable, signal?: AbortSignal): Promise<string> {
    const safe = name.replace(/[^\p{L}\p{N}._ -]+/gu, '_').slice(0, 100)
    const file = path.join(config.downloads, `${randomBytes(4).toString('hex')}_${safe}`)
    const out = fs.createWriteStream(file, { flags: 'wx', mode: 0o600 })
    let made = false
    out.once('open', () => (made = true))
    try {
      // The pipeline also closes Google's answer when the file cannot be opened.
      await pipeline(contents, out, { signal })
    } catch (error) {
      if (made) fs.rmSync(file, { force: true })
      throw error
    }
    return file
  }

  const draftProps: Record<string, Prop> = {
    account,
    to: people('Recipients, as email addresses.'),
    cc: people('Cc, as email addresses.'),
    bcc: people('Bcc, as email addresses.'),
    subject: { type: 'string', maxLength: 998, description: 'The subject.' },
    body: { type: 'string', maxLength: 500_000, description: 'The message text.' },
    html: { type: 'boolean', description: 'True if body is HTML (default: plain text).' },
    attachments: {
      type: 'array',
      maxItems: 10,
      item: { maxLength: 1000 },
      description: 'Absolute paths of files to attach, up to 25 MB in all.',
    },
    replyTo: id('A message id to reply to: the draft joins its thread.'),
  }
  const draftOf = (a: Record<string, unknown>) => ({
    to: (a.to as string[] | undefined) ?? [],
    cc: a.cc as string[] | undefined,
    bcc: a.bcc as string[] | undefined,
    subject: (a.subject as string | undefined) ?? '',
    body: (a.body as string | undefined) ?? '',
    html: a.html as boolean | undefined,
    attachments: attachments(a.attachments as string[] | undefined),
  })

  type Tool = {
    spec: ToolSpec
    run: (a: Record<string, unknown>, signal: AbortSignal) => Promise<ToolResult>
  }
  type Run<T> = (a: Record<string, unknown>, handle: T, signal: AbortSignal) => Promise<ToolResult>
  /** A tool that works in one linked account: the account is picked, and its service checked, first. */
  const mail = (spec: ToolSpec, run: Run<ReturnType<typeof gmail>>): Tool => ({
    spec,
    run: (a, signal) =>
      run(
        a,
        gmail(
          google,
          google.pick(a.account as string | undefined, CAP_OF[spec.name]),
          endpoints.gmail,
          signal,
        ),
        signal,
      ),
  })
  const disk = (spec: ToolSpec, run: Run<ReturnType<typeof drive>>): Tool => ({
    spec,
    run: (a, signal) =>
      run(
        a,
        drive(
          google,
          google.pick(a.account as string | undefined, CAP_OF[spec.name]),
          endpoints,
          signal,
        ),
        signal,
      ),
  })

  const tools: Tool[] = [
    {
      spec: {
        name: 'list_accounts',
        description: 'The linked Google accounts and what each allows.',
        props: {},
      },
      run: async () =>
        json({
          accounts: google.accounts.list().map((one) => ({
            account: one.email,
            can: one.reconnect ? [] : one.caps,
            ...(one.reconnect ? { needsReconnect: true } : {}),
          })),
        }),
    },
    mail(
      {
        name: 'gmail_search',
        description: 'Search Gmail, newest first. Gmail search words, such as from:ana is:unread.',
        props: {
          account,
          query: {
            type: 'string',
            maxLength: 500,
            description: 'Gmail search words. Empty: the latest.',
          },
          label: id('Only this label, by its id from gmail_labels.'),
          limit,
          page,
        },
      },
      async (a, m) =>
        json(
          await m.search(
            a.query as string | undefined,
            a.label as string | undefined,
            (a.limit as number | undefined) ?? 10,
            a.page as string | undefined,
          ),
        ),
    ),
    mail(
      {
        name: 'gmail_read',
        description: 'One message: headers, text and the list of its attachments.',
        props: { account, id: id('The message id, from gmail_search.') },
        required: ['id'],
      },
      async (a, m) => json(await m.read(a.id as string)),
    ),
    mail(
      {
        name: 'gmail_labels',
        description: 'The labels of the account.',
        props: { account },
      },
      async (_a, m) => json({ labels: await m.labels() }),
    ),
    mail(
      {
        name: 'gmail_download_attachment',
        description: 'Save a message attachment to downloads.',
        props: {
          account,
          id: id('The message id.'),
          attachment: id('The attachmentId, from gmail_read.'),
          name: { type: 'string', maxLength: 255, description: 'A file name to save it as.' },
        },
        required: ['id', 'attachment'],
      },
      async (a, m) => {
        const bytes = await m.attachment(a.id as string, a.attachment as string)
        const file = await save(
          (a.name as string | undefined) ?? 'attachment',
          Readable.from([bytes]),
        )
        return json({ saved: file, bytes: bytes.length })
      },
    ),
    mail(
      {
        name: 'gmail_list_drafts',
        description: 'The drafts of the account.',
        props: { account, limit, page },
      },
      async (a, m) =>
        json(await m.drafts((a.limit as number | undefined) ?? 10, a.page as string | undefined)),
    ),
    mail(
      {
        name: 'gmail_create_draft',
        description:
          'Make a draft. Nothing is sent: there is no tool for sending. The person sends it from Gmail.',
        props: draftProps,
        required: ['to', 'subject', 'body'],
        files: ['attachments'],
      },
      async (a, m) => json(await m.createDraft(draftOf(a), a.replyTo as string | undefined)),
    ),
    mail(
      {
        name: 'gmail_update_draft',
        description: 'Replace a draft with this recipient list, subject and text.',
        props: { ...draftProps, id: id('The draft id, from gmail_list_drafts.') },
        required: ['id', 'to', 'subject', 'body'],
        files: ['attachments'],
      },
      async (a, m) =>
        json(await m.updateDraft(a.id as string, draftOf(a), a.replyTo as string | undefined)),
    ),
    mail(
      {
        name: 'gmail_delete_draft',
        description: 'Delete a draft.',
        props: { account, id: id('The draft id, from gmail_list_drafts.') },
        required: ['id'],
      },
      async (a, m) => {
        await m.deleteDraft(a.id as string)
        return json({ deleted: true })
      },
    ),
    disk(
      {
        name: 'drive_search',
        description: 'Search Drive by name and contents.',
        props: {
          account,
          query: { type: 'string', minLength: 1, maxLength: 300, description: 'Words to find.' },
          limit,
          page,
        },
        required: ['query'],
      },
      async (a, d) =>
        json(
          await d.search(
            a.query as string,
            (a.limit as number | undefined) ?? 10,
            a.page as string | undefined,
          ),
        ),
    ),
    disk(
      {
        name: 'drive_list',
        description: 'The files in a folder, folders first.',
        props: {
          account,
          folder: id('The folder id (default: My Drive).'),
          limit,
          page,
        },
      },
      async (a, d) =>
        json(
          await d.children(
            (a.folder as string | undefined) ?? 'root',
            (a.limit as number | undefined) ?? 10,
            a.page as string | undefined,
          ),
        ),
    ),
    disk(
      {
        name: 'drive_get_file',
        description: 'The details of one file or folder.',
        props: { account, id: id('The file id.') },
        required: ['id'],
      },
      async (a, d) => json(await d.file(a.id as string)),
    ),
    disk(
      {
        name: 'drive_download',
        description:
          'Save a file to downloads. A Google document is saved as text, a sheet as csv, slides as pdf, unless "as" says otherwise.',
        props: {
          account,
          id: id('The file id.'),
          as: {
            type: 'string',
            enum: Object.keys(EXPORTS),
            description: 'For a Google document: the format to save it as.',
          },
        },
        required: ['id'],
      },
      async (a, d, signal) => {
        const got = await d.download(a.id as string, a.as as ExportName | undefined)
        if (!got.response?.body) throw new PublicToolError('This is a folder. Use drive_list.')
        const named =
          got.ext && !got.file.name.toLowerCase().endsWith(`.${got.ext}`)
            ? `${got.file.name}.${got.ext}`
            : got.file.name
        const body = Readable.fromWeb(got.response.body as never)
        const file = await save(named, body, signal)
        return json({ saved: file, name: got.file.name, bytes: fs.statSync(file).size })
      },
    ),
    disk(
      {
        name: 'drive_save_file',
        description:
          'Save a new file to Drive, from text or from a file. Existing files are never changed.',
        props: {
          account,
          name: {
            type: 'string',
            minLength: 1,
            maxLength: 255,
            description: 'The file name (default: the name of the file).',
          },
          text: { type: 'string', maxLength: 5_000_000, description: 'The contents, as text.' },
          file: {
            type: 'string',
            maxLength: 1000,
            description: 'Absolute path of a file.',
          },
          folder: id('The folder id to save in (default: My Drive).'),
        },
        files: ['file'],
      },
      async (a, d) => {
        const { text, file } = a as { text?: string; file?: string }
        if ((text === undefined) === (file === undefined))
          throw new PublicToolError('invalid arguments: give either "text" or "file"')
        const source =
          file !== undefined
            ? {
                name: path.basename(file),
                size: sizeOf(file),
                open: () => fs.createReadStream(file),
              }
            : {
                name: 'note.txt',
                size: Buffer.byteLength(text!),
                open: () => Readable.from([Buffer.from(text!)]),
              }
        const name = (a.name as string | undefined) ?? source.name
        const named = typeOfName(name)
        // A file keeps the type of its own name; a text note with no known extension is plain text.
        const type =
          file !== undefined
            ? typeOfName(source.name)
            : named === 'application/octet-stream'
              ? 'text/plain'
              : named
        return json(await d.upload(name, a.folder as string | undefined, type, source))
      },
    ),
    disk(
      {
        name: 'drive_create_folder',
        description: 'Make a new folder.',
        props: {
          account,
          name: { type: 'string', minLength: 1, maxLength: 255, description: 'The folder name.' },
          folder: id('The folder id to make it in (default: My Drive).'),
        },
        required: ['name'],
      },
      async (a, d) => json(await d.folder(a.name as string, a.folder as string | undefined)),
    ),
  ]

  return tools.map(({ spec, run }) => ({
    definition: definitionOf(spec),
    execute: (raw, signal) => run(parseArgs(spec, raw), signal),
  }))
}
