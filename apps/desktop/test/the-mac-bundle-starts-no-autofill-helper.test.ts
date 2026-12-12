import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))

const extendInfo = () =>
  (
    load(readFileSync(join(here, '../electron-builder.yml'), 'utf8')) as {
      mac: { extendInfo: Record<string, unknown> }
    }
  ).mac.extendInfo

describe('the macOS bundle', () => {
  it('offers one-time-code AutoFill only in fields marked for it, so a focused field starts no AutoFill helper', () => {
    expect(extendInfo().NSAutoFillRequiresTextContentTypeForOneTimeCodeOnMac).toBe(true)
  })

  // The ssh BroCrew starts for a server on the person's own network needs macOS's Local Network
  // permission; refused, it fails with "No route to host".
  it('tells macOS why BroCrew reaches the local network', () => {
    expect(extendInfo().NSLocalNetworkUsageDescription).toEqual(expect.any(String))
  })
})
