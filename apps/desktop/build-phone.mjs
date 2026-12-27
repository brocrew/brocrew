import { resolve } from 'node:path'

process.env.NODE_ENV ??= 'production'
const [{ build }, { default: vue }] = await Promise.all([
  import('vite'),
  import('@vitejs/plugin-vue'),
])

const root = resolve(import.meta.dirname, 'src/renderer')
await build({
  configFile: false,
  root,
  publicDir: false,
  define: {
    __BROCREW_RELEASE_BUILD__: JSON.stringify(process.env.BROCREW_RELEASE_BUILD === '1'),
  },
  plugins: [vue()],
  build: {
    outDir: resolve(import.meta.dirname, 'out/phone'),
    emptyOutDir: true,
    rollupOptions: { input: [resolve(root, 'phone.html'), resolve(root, 'phone-report.html')] },
  },
})
