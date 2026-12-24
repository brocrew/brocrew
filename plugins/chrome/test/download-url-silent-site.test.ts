import fs from 'node:fs'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { harness } from './fakes.js'
import { removeTempHomes } from '../../shared/test/remove-temp-home.js'

const endings: Array<() => unknown> = []
afterEach(async () => {
  for (const end of endings.splice(0)) await end()
})

async function downloadFrom(answer: RequestListener) {
  const site = createServer(answer)
  await new Promise<void>((ready) => site.listen(0, '127.0.0.1', ready))
  const h = harness()
  h.profile('fern')
  endings.push(
    () => site.closeAllConnections(),
    () => site.close(),
    () => removeTempHomes([h.home, path.dirname(h.downloads), h.uploadRoot]),
  )
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/report.txt`
  const { tabId } = (await h.call('open_tab', { profile: 'fern', url })).json as { tabId: string }
  return h.call('download_url', { tabId, url, timeoutMs: 1000 })
}

it('gives up on a site that never begins to answer, and says how to allow longer', async () => {
  await expect(downloadFrom(() => {})).rejects.toThrow(
    'the site did not begin to answer within 1 s; if it needs longer, call again with a larger timeoutMs (up to 300000)',
  )
})

it('does not cut off a file that takes longer than the limit to arrive', async () => {
  const saved = await downloadFrom((_request, response) => {
    response.write('first half, ')
    setTimeout(() => response.end('second half'), 1500)
  })
  expect(fs.readFileSync((saved.json as { path: string }).path, 'utf8')).toBe(
    'first half, second half',
  )
})
