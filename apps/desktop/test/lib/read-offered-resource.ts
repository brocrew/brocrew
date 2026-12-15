import {
  readOfferedFile,
  sha256Hex,
  type OfferedResource,
} from '../../src/main/resources/resources'

export function readOfferedResource(realPath: string): OfferedResource {
  const file = readOfferedFile(realPath)
  return file.ok ? { ...file, sha256: sha256Hex(file.bytes) } : file
}
