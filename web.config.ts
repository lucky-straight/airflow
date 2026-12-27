// Builds the web app: the same interface and engine as the desktop app, with the browser in place of the computer.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const here = import.meta.dirname, out = join(here, 'out/web'), { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')) as { version: string }
const SWAP: Record<string, string> = { 'node:events': 'src/web/events.ts', ws: 'src/web/ws.ts', [resolve(here, 'src/main/crypto.ts')]: 'src/web/crypto.ts' }
const swap = (): Plugin => ({
  name: 'browser-parts', enforce: 'pre',
  resolveId(id, from) { const to = SWAP[id] ?? (from && id.startsWith('.') ? SWAP[resolve(from, '..', id)] : undefined); return to && resolve(here, to) }
})
/** The service worker needs the list of files, which exists only at the end. */
const shell = (): Plugin => ({
  name: 'shell', apply: 'build',
  closeBundle() {
    const files = readdirSync(join(out, 'assets')).filter((f) => !/\.(woff|map)$/.test(f)).map((f) => '/assets/' + f), sw = join(out, 'sw.js')
    writeFileSync(sw, readFileSync(sw, 'utf8').replace('__BUILD__', `${version}-${Date.now().toString(36)}`).replace('/*__FILES__*/', ['/', '/icon.svg', '/icon-192.png', ...files].map((f) => JSON.stringify(f)).join(', ')))
  }
})
export default defineConfig({
  root: 'src/web', base: '/', plugins: [swap(), react(), shell()],
  define: { __VERSION__: JSON.stringify(version), 'process.env.AIRFLOW_GITHUB_CLIENT_ID': '""', 'process.env.AIRFLOW_WEB_RELAY': JSON.stringify(process.env.AIRFLOW_WEB_RELAY ?? 'wss://airflow-net.it') },
  worker: { format: 'es', plugins: () => [swap()] },
  build: { outDir: out, emptyOutDir: true, assetsInlineLimit: 0, target: 'es2022' },
  server: { port: 5180 }
})
