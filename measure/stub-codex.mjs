import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { renameSync, writeFileSync } from 'node:fs'

if (process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || process.arch !== 'arm64')
  throw new Error('Use the hosted Apple silicon lane')

const fromDesktop = createRequire(resolve('apps/desktop/package.json'))
const packageRoot = dirname(fromDesktop.resolve('@openai/codex-darwin-arm64/package.json'))
const codex = join(packageRoot, 'vendor/aarch64-apple-darwin/bin/codex')
renameSync(codex, codex + '.unused')
writeFileSync(
  codex,
  '#!/bin/sh\nif [ "$1" = "--version" ]; then printf "codex-cli 0.177.3\\n"; else exit 1; fi\n',
  { mode: 0o755 },
)
