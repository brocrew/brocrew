import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { renameSync, writeFileSync } from 'node:fs'

if (process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || process.arch !== 'arm64')
  throw new Error('Use a disposable hosted Apple silicon runner')

const fromDesktop = createRequire(resolve('apps/desktop/package.json'))
const packageRoot = dirname(fromDesktop.resolve('@openai/codex-darwin-arm64/package.json'))
const codex = join(packageRoot, 'vendor/aarch64-apple-darwin/bin/codex')
const fixture = process.argv[2]
const receipts = process.argv[3]
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"
renameSync(codex, codex + '.unused')
writeFileSync(codex, '#!/bin/sh\n' +
  'if [ "$1" = "--version" ]; then printf "codex-cli 0.177.3\\n"; exit 0; fi\n' +
  `exec ${quote(process.execPath)} ${quote(fixture)} ${quote(receipts)}\n`,
  { mode: 0o755 })
