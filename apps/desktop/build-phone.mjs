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
  plugins: [vue()],
  build: {
    outDir: resolve(import.meta.dirname, 'out/phone'),
    emptyOutDir: true,
    rollupOptions: { input: resolve(root, 'phone.html') },
  },
})
