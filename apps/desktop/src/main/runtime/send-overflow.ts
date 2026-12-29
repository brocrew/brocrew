import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { isOfferedLabel, type UserInputQuestion } from '@brobot2/runtime'
import { newResourceId } from '../ids'
import type { GivenInput } from '../../shared/documents'
import {
  keepResource,
  refuseResource,
  sha256Hex,
  unkeepResources,
  type OfferedFileBytes,
  type ResourceRefusal,
} from '../resources/resources'
import type { SendReceipt } from '../../shared/tool-outcome'
import { INLINE_TEXT_CHARS, PREVIEW_CHARS } from '../../shared/text-budgets'

export interface SendOverflow {
  readonly field: string
  readonly characters: number
  readonly file: GivenInput
}

/** Keep the complete text using the same bytes and input records as files a giver supplies. */
export function keepSendOverflow(
  root: string | undefined,
  field: string,
  text: string,
):
  | { readonly ok: true; readonly inline: string; readonly overflow: SendOverflow | null }
  | { readonly ok: false; readonly refusal: ResourceRefusal } {
  if (text.length <= INLINE_TEXT_CHARS) return { ok: true, inline: text, overflow: null }
  if (root === undefined)
    return { ok: false, refusal: refuseResource('resource-store-unavailable') }

  const name = overflowFilename(field)
  const bytes = Buffer.from(text, 'utf8')
  const kept = keepPlainSendFile(root, name, bytes)
  if (!kept.ok) return kept
  return {
    ok: true,
    inline: overflowPreview(text),
    overflow: {
      field,
      characters: text.length,
      file: {
        resource: newResourceId(),
        name,
        title: name,
        sha256: kept.sha256,
        bytes: bytes.length,
      },
    },
  }
}

/** A task's inputs: the files its sender handed over, then each long field's kept file. */
export function inputsWithOverflow(
  files: readonly {
    readonly title: string
    readonly name: string
    readonly sha256: string
    readonly bytes: { readonly length: number }
  }[],
  overflow: readonly SendOverflow[],
): GivenInput[] {
  return [
    ...files.map((file) => ({
      resource: newResourceId(),
      title: file.title,
      name: file.name,
      sha256: file.sha256,
      bytes: file.bytes.length,
    })),
    ...overflow.map((one) => one.file),
  ]
}

interface OverflowOnDisk {
  readonly field: string
  readonly characters: number
  readonly path: string
}

export type ReadableSendOverflow = SendOverflow | OverflowOnDisk

export function sendOverflowAttachment(
  overflow: ReadableSendOverflow,
): SendReceipt['attachments'][number] {
  return 'path' in overflow
    ? {
        path: overflow.path,
        name: overflowFilename(overflow.field),
        overflowField: overflow.field,
      }
    : { resource: overflow.file.resource, name: overflow.file.name, overflowField: overflow.field }
}

function sendOverflowPointer(overflow: ReadableSendOverflow): string {
  return 'path' in overflow
    ? `The full text is saved at ${overflow.path}: read the file.`
    : resourcePointer(overflow.file.resource)
}

export type PreparedSendText =
  | {
      readonly ok: true
      readonly text: string
      readonly preview?: string
      readonly overflow?: ReadableSendOverflow
    }
  | { readonly ok: false; readonly refusal: ResourceRefusal }

export type PreparedSendFiles =
  | { readonly ok: true; readonly files: SendReceipt['attachments'] }
  | { readonly ok: false; readonly refusal: ResourceRefusal }

function keepSentResource(
  root: string,
  name: string,
  bytes: Buffer,
):
  | {
      readonly ok: true
      readonly path: string
      readonly sha256: string
      readonly created: boolean
    }
  | { readonly ok: false; readonly refusal: ResourceRefusal } {
  // Isolate sent files from task resource deletion and preserve case-only filename differences.
  const subdir = 'sent'
  const sha256 = createHash('sha256').update(name).update('\0').update(bytes).digest('hex')
  const path = resolve(root, subdir, sha256, name)
  const kept = keepResource(root, { sha256, name, bytes }, subdir)
  if (kept.ok) return { ok: true, path, sha256, created: kept.created }
  return {
    ok: false,
    refusal: refuseResource('resource-could-not-be-kept', {
      path,
      problem: kept.cause ?? kept.problem,
    }),
  }
}

export function keepTasklessSendFiles(
  root: string,
  offered: readonly OfferedFileBytes[],
): PreparedSendFiles {
  const files: { path: string; name: string }[] = []
  const made: { readonly sha256: string; readonly name: string; readonly subdir: 'sent' }[] = []
  for (const { name, bytes } of offered) {
    const kept = keepSentResource(root, name, bytes)
    if (!kept.ok) {
      unkeepResources(root, made)
      return kept
    }
    if (kept.created) made.push({ sha256: kept.sha256, name, subdir: 'sent' })
    files.push({ path: kept.path, name })
  }
  return { ok: true, files }
}

export function sendFilesSaid(files: SendReceipt['attachments']): string {
  if (files.length === 0) return ''
  return (
    '\n\n' +
    files
      .map((file) =>
        'path' in file
          ? `Read the file ${file.path}.`
          : `Read ${file.name} with read_document using ${file.resource}.`,
      )
      .join('\n')
  )
}

export function questionPromptForModel(
  prompt: string,
  files: SendReceipt['attachments'] = [],
): string {
  const overflow = files.find((file) => file.overflowField === 'question')
  if (overflow === undefined) return prompt + sendFilesSaid(files)
  const pointer =
    'path' in overflow
      ? `The full text is saved at ${overflow.path}: read the file.`
      : resourcePointer(overflow.resource)
  return `${prompt} ${pointer}` + sendFilesSaid(files.filter((file) => file !== overflow))
}

const overflowFilename = (field: string): string => `${field.replaceAll('_', '-')}.txt`

function overflowPreview(text: string): string {
  return previewOf(text.trimStart(), INLINE_TEXT_CHARS)
}

function previewOf(text: string, limit: number): string {
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '')
}

interface AnswerPart {
  readonly part: string
  readonly answer: readonly string[]
}

export function answerTextForFile(parts: readonly AnswerPart[]): string {
  const first = parts[0]
  if (parts.length === 1 && first?.answer.length === 1) return first.answer[0] ?? ''
  return parts.map(({ part, answer }) => `${part}: ${answer.join(', ')}`).join('\n')
}

export function answerPreview(
  parts: readonly AnswerPart[],
  questions: readonly UserInputQuestion[] | undefined,
  overflow: ReadableSendOverflow,
): readonly AnswerPart[] {
  const pointer = sendOverflowPointer(overflow)
  let remaining = INLINE_TEXT_CHARS
  return parts.map(({ part, answer }) => {
    const question = questions?.find((one) => one.id === part)
    let pointed = false
    const shown: string[] = []
    for (const value of answer) {
      if (value === '' || (question !== undefined && isOfferedLabel(question, value))) {
        shown.push(value)
        continue
      }
      const preview = previewOf(value, remaining)
      remaining -= preview.length
      if (preview.length === value.length) shown.push(preview)
      else if (!pointed) {
        remaining = 0
        shown.push(preview === '' ? pointer : `${preview} ${pointer}`)
        pointed = true
      }
    }
    return { part, answer: shown }
  })
}

export function keepTasklessSendText(root: string, field: string, text: string): PreparedSendText {
  const kept = keepSentResource(root, overflowFilename(field), Buffer.from(text, 'utf8'))
  if (!kept.ok) return kept
  const overflow = { field, characters: text.length, path: kept.path }
  const preview = overflowPreview(text)
  return {
    ok: true,
    text: `${preview} ${sendOverflowPointer(overflow)}`,
    preview,
    overflow,
  }
}

/** Keep a sent file or a long field's text as any other kept file is: under its bytes' SHA-256. */
export function keepPlainSendFile(
  root: string,
  name: string,
  body: Buffer,
):
  | { readonly ok: true; readonly sha256: string; readonly created: boolean }
  | { readonly ok: false; readonly refusal: ResourceRefusal } {
  const sha256 = sha256Hex(body)
  const kept = keepResource(root, { sha256, name, bytes: body })
  if (kept.ok) return { ok: true, sha256, created: kept.created }
  return {
    ok: false,
    refusal: refuseResource('resource-could-not-be-kept', {
      path: resolve(root, sha256, name),
      problem: kept.problem,
    }),
  }
}

export function textWithOverflowResource(inline: string, resource: string | undefined): string {
  return resource === undefined ? inline : `${inline} ${resourcePointer(resource)}`
}

function resourcePointer(resource: string): string {
  return `The full text is attached as ${resource}: read it with read_document.`
}

export function sendOverflowSaid({ field, characters, file }: SendOverflow): string {
  return ` Your ${field} was ${characters.toLocaleString('en-US')} characters, so the full text is attached as ${file.name} (${file.resource}).`
}

export function outboundOverflowSaid(overflow: ReadableSendOverflow): string {
  const { field, characters } = overflow
  const place =
    'path' in overflow
      ? `saved at ${overflow.path}`
      : `attached as ${overflow.file.name} (${overflow.file.resource})`
  return ` Your ${field} was ${characters.toLocaleString('en-US')} characters, so the full text is ${place}; the message shows its start.`
}

/** What {@link sendOverflowPointer} and {@link sendFilesSaid} put under a message's words. */
const ITS_FILES = new RegExp(
  '(?: The full text is (?:attached as res_[a-f0-9]{32}: read it with read_document|' +
    'saved at [^\\n]+: read the file)\\.)?(?:\\n\\n(?:Read (?:the file [^\\n]+|' +
    '[^\\n]+ with read_document using res_[a-f0-9]{32})\\.(?:\\n(?=Read )|$))+)?$',
)

/** Boundaries of the generated suffix in a message_agent send. */
export interface SentFileSuffix {
  readonly wordsEnd: number
  readonly filesStart: number
  readonly fileCount: number
}

/** A sent message's record keeps its start and, when known, its files or their count. */
export function headAndItsFiles(
  words: string,
  headOf: (text: string, limit: number) => number,
  sentFileSuffix?: SentFileSuffix,
): { readonly text: string; readonly clipped?: true } {
  if (words.length <= PREVIEW_CHARS) return { text: words }
  if (sentFileSuffix !== undefined) {
    const { wordsEnd, filesStart, fileCount } = sentFileSuffix
    const own = words.slice(0, wordsEnd)
    const head = own.slice(0, headOf(own, PREVIEW_CHARS))
    const suffix = words.slice(wordsEnd)
    if (suffix.length <= PREVIEW_CHARS) return { text: head + suffix, clipped: true }

    const summary =
      fileCount === 0
        ? ''
        : `\n\n${String(fileCount)} ${fileCount === 1 ? 'file' : 'files'} attached.`
    const overflow = words.slice(wordsEnd, filesStart)
    const pointer = overflow.length + summary.length <= PREVIEW_CHARS ? overflow : ''
    return { text: head + pointer + summary, clipped: true }
  }
  const itsFiles = ITS_FILES.exec(words)?.[0] ?? ''
  const kept = itsFiles.length <= PREVIEW_CHARS ? itsFiles : ''
  const own = words.slice(0, words.length - kept.length)
  return { text: own.slice(0, headOf(own, PREVIEW_CHARS)) + kept, clipped: true }
}
