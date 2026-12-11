import { randomBytes } from 'node:crypto'

export interface Attachment {
  name: string
  type: string
  bytes: Buffer
}
export interface Draft {
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  body: string
  html?: boolean
  inReplyTo?: string
  references?: string
  attachments?: Attachment[]
}

const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  html: 'text/html',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
export const typeOfName = (name: string): string =>
  TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream'

/** A header value on one line: a line break in it would add headers. */
const oneLine = (value: string): string => value.replace(/[\r\n]+/g, ' ').trim()
const wrapped = (bytes: Buffer): string => bytes.toString('base64').replace(/.{76}/g, '$&\r\n')
const word = (text: string): string =>
  /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text).toString('base64')}?=`
const quoted = (name: string): string => `"${name.replace(/["\\]/g, '_')}"`

/** The message as RFC 2822 text, base64url, as Gmail's draft calls want it. */
export function rawMessage(draft: Draft): string {
  const list = (name: string, values: string[] | undefined): string[] =>
    values?.length ? [`${name}: ${values.map(oneLine).join(', ')}`] : []
  const text = [
    `Content-Type: ${draft.html ? 'text/html' : 'text/plain'}; charset=UTF-8`,
    'Content-Transfer-Encoding: base64',
    '',
    wrapped(Buffer.from(draft.body)),
  ]
  const top = [
    'MIME-Version: 1.0',
    ...list('To', draft.to),
    ...list('Cc', draft.cc),
    ...list('Bcc', draft.bcc),
    `Subject: ${word(oneLine(draft.subject))}`,
    ...(draft.inReplyTo ? [`In-Reply-To: ${oneLine(draft.inReplyTo)}`] : []),
    ...(draft.references ? [`References: ${oneLine(draft.references)}`] : []),
  ]
  let lines: string[]
  if (draft.attachments?.length) {
    const boundary = `brocrew-${randomBytes(12).toString('hex')}`
    lines = [
      ...top,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      ...text,
      ...draft.attachments.flatMap((file) => [
        `--${boundary}`,
        `Content-Type: ${file.type}; name=${quoted(word(file.name))}`,
        `Content-Disposition: attachment; filename=${quoted(word(file.name))}`,
        'Content-Transfer-Encoding: base64',
        '',
        wrapped(file.bytes),
      ]),
      `--${boundary}--`,
    ]
  } else lines = [...top, ...text]
  return Buffer.from(lines.join('\r\n')).toString('base64url')
}
