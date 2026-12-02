import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'

it('reports file identity across a rename and replacement on this platform', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-file-identity-'))
  const same = (left, right) => left.dev === right.dev && left.ino === right.ino
  const metadata = (stat, bigintStat) => ({
    dev: stat.dev,
    ino: stat.ino,
    bigintDev: String(bigintStat.dev),
    bigintIno: String(bigintStat.ino),
    birthtimeMs: stat.birthtimeMs,
    bigintBirthtimeNs: String(bigintStat.birthtimeNs),
  })
  let attemptedPairs = 0
  let completedPairs = 0
  let numericPreMatch = 0
  let numericAccepted = 0
  let numericPostMismatch = 0
  let bigintProblem = 0
  let firstSample
  let firstNumericPreMatch
  let firstNumericAccepted
  let firstNumericPostMismatch
  let firstBigintProblem
  try {
    for (let index = 0; index < 32; index += 1) {
      attemptedPairs += 1
      const file = path.join(root, `file-${index}.txt`)
      const old = `${file}.old`
      fs.writeFileSync(file, 'original')
      const before = fs.lstatSync(file)
      const beforeBig = fs.lstatSync(file, { bigint: true })
      fs.renameSync(file, old)
      fs.writeFileSync(file, 'replacement')
      const oldNow = fs.lstatSync(old)
      const oldBig = fs.lstatSync(old, { bigint: true })
      const fd = fs.openSync(file, 'r')
      let opened
      let openedBig
      let post
      let postBig
      try {
        opened = fs.fstatSync(fd)
        openedBig = fs.fstatSync(fd, { bigint: true })
        post = fs.statSync(file)
        postBig = fs.statSync(file, { bigint: true })
      } finally {
        fs.closeSync(fd)
      }
      const sample = {
        before: metadata(before, beforeBig),
        renamedOriginal: metadata(oldNow, oldBig),
        opened: metadata(opened, openedBig),
        post: metadata(post, postBig),
      }
      firstSample ??= sample
      if (same(before, opened)) {
        numericPreMatch += 1
        firstNumericPreMatch ??= sample
      }
      if (same(before, opened) && same(opened, post)) {
        numericAccepted += 1
        firstNumericAccepted ??= sample
      }
      if (!same(opened, post)) {
        numericPostMismatch += 1
        firstNumericPostMismatch ??= sample
      }
      if (!same(beforeBig, oldBig) || !same(openedBig, postBig) || same(beforeBig, openedBig)) {
        bigintProblem += 1
        firstBigintProblem ??= sample
      }
      completedPairs += 1
    }
  } finally {
    console.log(
      JSON.stringify({
        platform: process.platform,
        node: process.version,
        attemptedPairs,
        completedPairs,
        numericPreMatch,
        numericAccepted,
        numericPostMismatch,
        bigintProblem,
        firstSample,
        firstNumericPreMatch,
        firstNumericAccepted,
        firstNumericPostMismatch,
        firstBigintProblem,
      }),
    )
    fs.rmSync(root, { recursive: true, force: true })
  }
  expect(completedPairs).toBe(32)
  expect(bigintProblem).toBe(0)
})
