import * as nodeFs from 'node:fs'
import * as nodePromises from 'node:fs/promises'

/**
 * Node's own file calls, for a person's files. Electron's show an app's `.asar` archive as a folder,
 * and keep one they have looked in open until BroCrew quits, so on Windows nobody can replace it.
 */
const original = process.getBuiltinModule('original-fs') as typeof nodeFs | undefined

export const plainFs: typeof nodeFs = original ?? nodeFs
export const plainPromises: typeof nodePromises = original?.promises ?? nodePromises
