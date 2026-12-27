import type { QuestionFiles } from '../../../shared/question-contracts'
import type { KeptFile } from '../../../shared/runtime-ipc'
import { namedBy, type FilesOnScreen } from './files-kept'
import { legacyQuestionFiles, namedFile, tasklessFile } from './legacy-question-files'

type NamedFile = QuestionFiles[number]

const LISTS = [' Its new inputs: ', ' Its inputs: ', ' Its resources: ']
const LIST_ENDS = '. Read one with read_document.'

/** The app's sentence about a long text whose start the words give, where more words follow it. */
const POINTER =
  /(?<= )The full text is (?:attached as (res_[a-f0-9]{32}): read it with read_document|saved at (\S.*?): read the file)\./g
const FULL_TEXT = 'Full text'

/** The files this app says it kept, in its own answer to one of its tools. */
export const filesKeptSaid = (answer: string | undefined): readonly string[] =>
  answer?.match(/\bres_[a-f0-9]{32}\b/g) ?? []

/** The app's own list of files at the end of a notice: `Its new inputs: res_… (plan.md), …`. */
function listedAtTheEnd(text: string): { text: string; files: readonly NamedFile[] } {
  const none = { text, files: [] }
  if (!text.endsWith(LIST_ENDS)) return none
  const lead = LISTS.find((one) => text.includes(one))
  if (lead === undefined) return none
  const at = text.lastIndexOf(lead)
  const files = text
    .slice(at + lead.length, -LIST_ENDS.length)
    .split(/, (?=res_[a-f0-9]{32} \()/)
    .map((one) => /^(res_[a-f0-9]{32}) \((.+)\)$/.exec(one))
  if (!files.every((one) => one !== null)) return none
  return {
    text: text.slice(0, at),
    files: files.map(([, resource = '', name = '']) => ({ resource, name })),
  }
}

/**
 * Words this app carried between agents. The lines it put under them name files for the agent; a
 * person gets those as rows to press. `already` are rows the entry shows anyway.
 */
export function wordsAndTheirFiles(
  carried: string,
  onScreen: FilesOnScreen | null,
  already: readonly KeptFile[] = [],
): { readonly text: string; readonly files: readonly (KeptFile | NamedFile)[] } {
  const listed = listedAtTheEnd(carried)
  const { text, files } = legacyQuestionFiles(listed.text, undefined, FULL_TEXT)
  // A question's or a notice's words go on after these lines, so there they stay in the words.
  const pointed = [...text.matchAll(POINTER)].map(([, resource, path = '']) => {
    const file = resource === undefined ? tasklessFile(path) : { resource }
    return file === null ? null : { ...file, name: FULL_TEXT }
  })
  const between = [...pointed, ...text.split('\n').map((line) => namedFile(line))].filter(
    (file) => file !== null,
  )
  const shown = new Set(already.map((file) => file.resourceId))
  const named = [...between, ...files, ...listed.files].flatMap((file): (KeptFile | NamedFile)[] =>
    !('resource' in file)
      ? [file]
      : shown.has(file.resource)
        ? []
        : [namedBy([file.resource], onScreen).rows[0] ?? file],
  )
  return { text, files: [...already, ...named] }
}
