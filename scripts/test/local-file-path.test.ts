import { expect, it } from 'vitest'
import {
  LocalFileGuardError as ChromeFileError,
  openGuardedFile as openChromeFile,
} from '../../plugins/chrome/src/localFileGuard.js'
import {
  LocalFileGuardError as WhatsAppFileError,
  openGuardedFile as openWhatsAppFile,
} from '../../plugins/whatsapp/src/localFileGuard.js'

const readers = [
  {
    name: 'Chrome',
    open: (input: unknown) =>
      openChromeFile(input, {
        roots: [],
        hostHome: 'C:\\Users\\fictional',
        mount: '',
        maxBytes: 1024,
        platform: 'win32',
      }),
    FileError: ChromeFileError,
  },
  {
    name: 'WhatsApp',
    open: (input: unknown) => openWhatsAppFile(input, { roots: [], platform: 'win32' }),
    FileError: WhatsAppFileError,
  },
]

for (const reader of readers) {
  it.each([undefined, null, 42, '', '  ', 'a'.repeat(1001), 'file\0name', 'C:\\file:stream'])(
    `${reader.name} keeps invalid path errors in its own error class: %j`,
    (input) => {
      expect(() => reader.open(input)).toThrow(reader.FileError)
      expect(() => reader.open(input)).toThrow(
        'This file cannot be used: the path is missing or invalid.',
      )
    },
  )

  it.each(['\\\\server\\share', '//server/share', '  \\\\?\\C:\\file', '\\\\.\\device'])(
    `${reader.name} keeps network and device path errors: %s`,
    (input) => {
      expect(() => reader.open(input)).toThrow(reader.FileError)
      expect(() => reader.open(input)).toThrow('network (UNC) and device paths')
    },
  )
}
