// Build-time only: bundles the server program, which runs on a server under its own Node, into
// one file the app carries and installs there.
import { createRequire } from 'node:module'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const req = createRequire(resolve(root, 'apps/desktop/package.json'))
export async function buildServerProgram({
  entry = resolve(root, 'apps/desktop/src/server/main.ts'),
  out = resolve(root, 'apps/desktop/resources/brocrew-server/server.mjs'),
} = {}) {
  const { build } = req(req.resolve('esbuild', { paths: [req.resolve('vite')] }))
  await build({
    absWorkingDir: root,
    entryPoints: [entry],
    outfile: out,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    bundle: true,
    legalComments: 'eof',
    banner: {
      js: "import{createRequire as brocrewRequire}from'node:module';const require=brocrewRequire(import.meta.url);",
    },
  })
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await buildServerProgram()
