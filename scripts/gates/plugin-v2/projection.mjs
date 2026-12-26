import fs from 'node:fs'
import path from 'node:path'
import { projectBuild } from './project-build.mjs'
import { demand } from './contract.mjs'
import { projectDiagnostics } from './diagnostics.mjs'

export function project(repo, options) {
  const main = path.join(repo, 'apps/desktop/src/main/index.ts')
  const composition = path.join(repo, 'apps/desktop/src/main/runtime-host-composition.ts')
  const original = {
    main: fs.readFileSync(main, 'utf8'),
    // A staged source from before card 74 has no composition file.
    composition: fs.existsSync(composition) ? fs.readFileSync(composition, 'utf8') : null,
  }
  const together = original.composition === null
  const p = projectBuild(
    original.main,
    together ? null : original.composition,
    options.appData,
    options.browser,
    repo,
  )
  const { entry, composition: composed } = p
  demand(!entry.includes('fixtureSource:') && !entry.includes('repo-fixture'))
  fs.writeFileSync(main, entry)
  if (!together) fs.writeFileSync(composition, composed)
  const diagnostics = options.diagnostics ? projectDiagnostics(repo, options.root) : null
  return {
    restore() {
      diagnostics?.restore()
      fs.writeFileSync(main, original.main)
      if (!together) fs.writeFileSync(composition, original.composition)
      demand(
        fs.readFileSync(main, 'utf8') === original.main &&
          (together || fs.readFileSync(composition, 'utf8') === original.composition),
      )
    },
  }
}
