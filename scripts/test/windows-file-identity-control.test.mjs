import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'

it('reports file identity across a rename and replacement on this platform', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-file-identity-'))
  let numericMatches = 0
  let firstNumericMatch
  try {
    for (let index = 0; index < 32; index += 1) {
      const file = path.join(root, `file-${index}.txt`)
      const old = `${file}.old`
      fs.writeFileSync(file, 'original')
      const before = fs.lstatSync(file)
      const beforeBig = fs.lstatSync(file, { bigint: true })
      fs.renameSync(file, old)
      fs.writeFileSync(file, 'replacement')
      const oldBig = fs.lstatSync(old, { bigint: true })
      const replacement = fs.statSync(file)
      const replacementBig = fs.statSync(file, { bigint: true })
      const fd = fs.openSync(file, 'r')
      let opened
      let openedBig
      try {
        opened = fs.fstatSync(fd)
        openedBig = fs.fstatSync(fd, { bigint: true })
      } finally {
        fs.closeSync(fd)
      }

      if (before.dev === replacement.dev && before.ino === replacement.ino) {
        numericMatches += 1
        firstNumericMatch ??= {
          before: { dev: before.dev, ino: before.ino, birthtimeMs: before.birthtimeMs },
          replacement: {
            dev: replacement.dev,
            ino: replacement.ino,
            birthtimeMs: replacement.birthtimeMs,
          },
          opened: { dev: opened.dev, ino: opened.ino },
          bigintInodes: [String(beforeBig.ino), String(replacementBig.ino), String(openedBig.ino)],
          bigintBirthtimes: [String(beforeBig.birthtimeNs), String(replacementBig.birthtimeNs)],
        }
      }
      expect(oldBig.dev).toBe(beforeBig.dev)
      expect(oldBig.ino).toBe(beforeBig.ino)
      expect(openedBig.dev).toBe(replacementBig.dev)
      expect(openedBig.ino).toBe(replacementBig.ino)
      expect(replacementBig.ino).not.toBe(beforeBig.ino)
    }
  } finally {
    console.log(
      JSON.stringify({ platform: process.platform, pairs: 32, numericMatches, firstNumericMatch }),
    )
    fs.rmSync(root, { recursive: true, force: true })
  }
})
