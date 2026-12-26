import { resolve } from 'node:path'
import {
  asAddedLines,
  asReplacedLines,
  withinTheLimit,
  type AskedFileChange,
} from '../asked-file-changes'
import { eachAddedOrReplaced } from '../whether-a-file-is-there'
import { readOptionalString } from '../wire-values'

/** The file one of Claude's own tools wants to change and its lines; undefined for any other call. */
export async function askedEditOf(
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
): Promise<AskedFileChange[] | undefined> {
  const path = readOptionalString(input, 'file_path')
  if (path === undefined) return undefined
  const whole = async (content: string): Promise<AskedFileChange[]> => {
    const [status = 'touched'] = await eachAddedOrReplaced([resolve(cwd, path)])
    return withinTheLimit([{ path, status, lines: asAddedLines(content) }])
  }
  if (toolName === 'Write') {
    const content = input['content']
    return typeof content === 'string' ? whole(content) : undefined
  }
  const before = input['old_string']
  const after = input['new_string']
  if (toolName !== 'Edit' || typeof before !== 'string' || typeof after !== 'string')
    return undefined
  // An edit that replaces nothing writes the file.
  if (before === '') return whole(after)
  return withinTheLimit([
    {
      path,
      status: 'modified',
      lines: asReplacedLines(before, after),
      ...(input['replace_all'] === true ? { everywhere: true } : {}),
    },
  ])
}
