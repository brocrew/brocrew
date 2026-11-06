// Dependencies for the independent historical encoder, never used by product code.
import { open } from 'node:fs/promises'
export { pinDirectory } from '../../../src/main/plugins/private-files'
export const isPrivateEntry = (_stat: unknown, _mask: number) => true
export const openFileNotThroughALink = (path: string, flags: number) => open(path, flags)
export const isImmutableFile = (stat: { isFile(): boolean }) => stat.isFile()
