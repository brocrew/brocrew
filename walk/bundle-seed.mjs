// Bundles seed-entry.ts (or SEED_ENTRY) as CommonJS (as the tests bundle a worker), packages left outside.
import { createRequire } from 'node:module'
import { isAbsolute, resolve } from 'node:path'
import { build } from 'vite'

const APP = resolve(import.meta.dirname, '..')
const require = createRequire(resolve(APP, 'package.json'))
const FROM = [APP, resolve(APP, '../../packages/runtime'), resolve(APP, '../../packages/shared')]
const outside = (id) =>
  !id.startsWith('.') && !isAbsolute(id) && !/^(?:apps|packages)\//.test(id) && !id.startsWith('@brobot2/')
await build({
  configFile: false,
  root: APP,
  logLevel: 'error',
  plugins: [{ name: 'workspace-packages', enforce: 'pre', resolveId: (id) => (id.startsWith('@brobot2/') ? require.resolve(id, { paths: [APP] }) : null) }],
  build: {
    outDir: process.argv[2],
    emptyOutDir: false,
    minify: false,
    lib: { entry: resolve(import.meta.dirname, process.env.SEED_ENTRY ?? 'seed-entry.ts'), formats: ['cjs'], fileName: () => 'seed.cjs' },
    rollupOptions: { external: outside, output: { paths: (id) => require.resolve(id, { paths: FROM }).replaceAll('\\', '/') } },
  },
})
console.log('bundled', resolve(process.argv[2], 'seed.cjs'))
