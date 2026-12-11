import { randomBytes } from 'node:crypto'
import type { Account } from './accounts.js'
import type { Endpoints, Google } from './google.js'

const FOLDER = 'application/vnd.google-apps.folder'
const FIELDS = 'id,name,mimeType,size,modifiedTime,parents,webViewLink,owners(emailAddress)'
const LIST_FIELDS = `nextPageToken,files(${FIELDS})`

interface DriveFile {
  id: string
  name: string
  mimeType: string
  size?: string
  modifiedTime?: string
  parents?: string[]
  webViewLink?: string
  owners?: Array<{ emailAddress?: string }>
}

const shown = (f: DriveFile) => ({
  id: f.id,
  name: f.name,
  type: f.mimeType,
  folder: f.mimeType === FOLDER,
  ...(f.size ? { bytes: Number(f.size) } : {}),
  modified: f.modifiedTime,
  parents: f.parents,
  link: f.webViewLink,
  owner: f.owners?.[0]?.emailAddress,
})

/** What a Google document becomes when downloaded: a sensible default, or the one asked for. */
export const EXPORTS = Object.freeze({
  pdf: { type: 'application/pdf', ext: 'pdf' },
  text: { type: 'text/plain', ext: 'txt' },
  csv: { type: 'text/csv', ext: 'csv' },
  html: { type: 'text/html', ext: 'html' },
  docx: {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: 'docx',
  },
  xlsx: { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' },
  pptx: {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ext: 'pptx',
  },
  png: { type: 'image/png', ext: 'png' },
})
export type ExportName = keyof typeof EXPORTS
const NATIVE_DEFAULT: Record<string, ExportName> = {
  'application/vnd.google-apps.document': 'text',
  'application/vnd.google-apps.spreadsheet': 'csv',
  'application/vnd.google-apps.presentation': 'pdf',
  'application/vnd.google-apps.drawing': 'png',
}

/** A single-quoted value inside a Drive query. */
const quote = (value: string): string => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

export function drive(
  google: Google,
  account: Account,
  endpoints: Endpoints,
  signal?: AbortSignal,
) {
  const metadata = (id: string) =>
    google.json<DriveFile>(account, `${endpoints.drive}/files/${encodeURIComponent(id)}`, {
      query: { fields: FIELDS, supportsAllDrives: 'true' },
      signal,
    })
  async function list(q: string, limit: number, page: string | undefined, order?: string) {
    const body = await google.json<{ files?: DriveFile[]; nextPageToken?: string }>(
      account,
      `${endpoints.drive}/files`,
      {
        query: {
          q,
          pageSize: limit,
          pageToken: page,
          fields: LIST_FIELDS,
          orderBy: order,
          supportsAllDrives: 'true',
          includeItemsFromAllDrives: 'true',
        },
        signal,
      },
    )
    return {
      files: (body.files ?? []).map(shown),
      ...(body.nextPageToken ? { nextPage: body.nextPageToken } : {}),
    }
  }
  /** Multipart upload: the file's details, then its bytes, in one request. The bytes are streamed. */
  async function upload(
    name: string,
    parent: string | undefined,
    type: string,
    content: { size: number; open(): AsyncIterable<Uint8Array> },
  ) {
    const boundary = `brocrew-${randomBytes(12).toString('hex')}`
    const details = JSON.stringify({ name, ...(parent ? { parents: [parent] } : {}) })
    const head = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${details}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`,
    )
    const tail = Buffer.from(`\r\n--${boundary}--`)
    return shown(
      await google.json<DriveFile>(account, `${endpoints.driveUpload}/files`, {
        method: 'POST',
        query: { uploadType: 'multipart', fields: FIELDS, supportsAllDrives: 'true' },
        headers: { 'content-type': `multipart/related; boundary=${boundary}` },
        stream: {
          length: head.length + content.size + tail.length,
          open: async function* () {
            yield head
            yield* content.open()
            yield tail
          },
        },
        timeoutMs: 1_800_000,
        signal,
      }),
    )
  }
  return {
    search: (words: string, limit: number, page?: string) =>
      list(
        `(name contains ${quote(words)} or fullText contains ${quote(words)}) and trashed = false`,
        limit,
        page,
      ),
    children: (folder: string, limit: number, page?: string) =>
      list(`${quote(folder)} in parents and trashed = false`, limit, page, 'folder,name'),
    file: async (id: string) => shown(await metadata(id)),
    upload,
    async folder(name: string, parent?: string) {
      return shown(
        await google.json<DriveFile>(account, `${endpoints.drive}/files`, {
          method: 'POST',
          query: { fields: FIELDS, supportsAllDrives: 'true' },
          json: { name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) },
          signal,
        }),
      )
    },
    /** The response to stream to disk, with the name and extension to save it under. */
    async download(id: string, as?: ExportName) {
      const file = await metadata(id)
      if (file.mimeType === FOLDER) return { file, response: null, ext: '' }
      const native = file.mimeType.startsWith('application/vnd.google-apps.')
      const kind = as ?? NATIVE_DEFAULT[file.mimeType] ?? 'pdf'
      const response = native
        ? await google.request(
            account,
            `${endpoints.drive}/files/${encodeURIComponent(id)}/export`,
            {
              query: { mimeType: EXPORTS[kind].type },
              timeoutMs: 300_000,
              signal,
            },
          )
        : await google.request(account, `${endpoints.drive}/files/${encodeURIComponent(id)}`, {
            query: { alt: 'media', supportsAllDrives: 'true' },
            timeoutMs: 1_800_000,
            signal,
          })
      return { file, response, ext: native ? EXPORTS[kind].ext : '' }
    },
  }
}
