// One real staging body, called by the hosted owner and bounded fake-boundary controls.
// Imports are pure. No Git/process/ACL operation exists without the explicit injected boundary.
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { demand, hash, releasedAppVersion } from './contract.mjs'

export async function stageSource({ temp, repository, observe, command, privateRoot, cleanup }) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(temp, 'plugin-v2-'))),
    records = []
  try {
    await privateRoot(root, records)
    const a = await observe(records, root)
    fs.writeFileSync(path.join(root, 'observed-source.json'), JSON.stringify(a), {
      flag: 'wx',
      mode: 0o600,
    })
    fs.writeFileSync(path.join(root, 'gate-token'), randomBytes(32).toString('hex'), {
      flag: 'wx',
      mode: 0o600,
    })
    const repo = path.join(root, 'repo')
    await command(
      'git',
      ['clone', '--shared', '--no-checkout', '--template=', repository, repo],
      root,
      records,
    )
    await command(
      'git',
      [
        '-c',
        `core.hooksPath=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`,
        'checkout',
        '--detach',
        a.routeCommit,
      ],
      root,
      records,
      { cwd: repo },
    )
    const source = (
      await command('git', ['rev-parse', 'HEAD'], root, records, { cwd: repo })
    ).trim()
    demand(source === a.routeCommit)
    const tags = await command('git', ['tag', '--list', 'v*'], root, records, { cwd: repo })
    // The app is built as the newest published release the staged source knows of.
    demand(releasedAppVersion(tags) === a.appVersion)
    fs.writeFileSync(path.join(root, 'staged'), hash(Buffer.from(JSON.stringify(a))), {
      flag: 'wx',
      mode: 0o600,
    })
    return root
  } catch (error) {
    await cleanup(root, records)
    throw error
  }
}
