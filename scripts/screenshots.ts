// Runs two copies of the app against a throwaway relay, plays a short session, and takes the pictures used in the README and on the site.
// Usage: npm run build && node scripts/screenshots.ts [folder]
// With a folder it saves every screen there. Without one it updates only the published pictures.
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { _electron, chromium, type ElectronApplication, type Page } from 'playwright-core'
import electron from 'electron'
import { startRelay } from '../relay/server.ts'

const out = process.argv[2] ?? 'docs/images'
// QUICK=1 skips the first minutes and the empty places, to look at the rest sooner.
const quick = !!process.env.QUICK
// SHOW=it takes the pictures in another language. LANE=1 lets a second run work next to the first.
const show = process.env.SHOW, lane = Number(process.env.LANE ?? 0)
const published = ['chat', 'permissions', 'diff', 'board', 'viewer', 'files', 'agents', 'web', 'phone'], full = !!process.argv[2]
mkdirSync(out, { recursive: true })
const PORT = 47990 + lane, relayDir = mkdtempSync(join(tmpdir(), 'airflow-relay-'))
const relay = await startRelay({ port: PORT, dataDir: relayDir, origin: `ws://localhost:${PORT}` })
const support = process.platform === 'darwin' ? join(homedir(), 'Library/Application Support') : process.env.APPDATA!
const profiles = [`demo-a${lane}`, `demo-b${lane}`]
const clean = (): void => profiles.forEach((p) => rmSync(join(support, `Airflow-${p}`), { recursive: true, force: true }))
clean()
const apps: ElectronApplication[] = []
// A home folder of its own, so that connecting an agent never touches the real settings of whoever runs this.
const home = mkdtempSync(join(tmpdir(), 'airflow-home-')), bin = join(home, '.local/bin')
mkdirSync(bin, { recursive: true })
for (const name of ['claude', 'codex', 'opencode', 'goose']) { writeFileSync(join(bin, name), '#!/bin/sh\nexit 0\n'); chmodSync(join(bin, name), 0o755) }
const open = async (profile: string): Promise<Page> => {
  const app = await _electron.launch({ executablePath: electron as unknown as string, args: ['.', '--use-mock-keychain', '--force-device-scale-factor=2', '-AppleLanguages', '(en)', '--lang=en-US'], env: { ...process.env, AIRFLOW_PROFILE: profile, AIRFLOW_HIDDEN: '1', AIRFLOW_HOME: home, SHELL: '/bin/sh', HISTFILE: '/dev/null', PS1: '$ ', PATH: [bin, '/usr/bin', '/bin'].join(delimiter) } as Record<string, string> })
  apps[profiles.indexOf(profile)] = app
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => console.log('PAGE ERROR', profile, e.message))
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', profile, m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1400, 880))
  return page
}
const call = async (p: Page, name: string, ...args: unknown[]): Promise<any> => {
  const r = (await p.evaluate(([n, a]) => window.airflow.call(n as string, ...(a as unknown[])), [name, args] as const)) as { ok?: any; error?: string }
  if (r.error) throw new Error(`${name}: ${r.error}`)
  return r.ok
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const shot = async (p: Page, name: string): Promise<void> => { 
  if (!process.argv[2] && !published.includes(name)) return
  if (show) await call(p, 'settings', { language: show }).catch(() => {})
  await sleep(show ? 400 : 650); await p.screenshot({ path: join(out, name + '.png') }); console.log('shot', name)
  if (show) await call(p, 'settings', { language: 'en' }).catch(() => {})
}

const project = mkdtempSync(join(tmpdir(), 'tidepool-'))
const git = (...a: string[]): void => { execFileSync('git', ['-C', project, '-c', 'user.name=demo', '-c', 'user.email=demo@example.com', ...a]) }
mkdirSync(join(project, 'src/auth'), { recursive: true })
writeFileSync(join(project, 'src/auth/session.ts'), 'export function readSession(token: string) {\n  return JSON.parse(atob(token))\n}\n')
writeFileSync(join(project, 'src/routes.ts'), 'export const routes = ["/", "/login"]\n')
git('init', '-q', '-b', 'main'); git('remote', 'add', 'origin', 'https://github.com/lucky-straight/airflow.git'); git('add', '.'); git('commit', '-qm', 'start'); git('switch', '-qc', 'fix/session-expiry')

try {
  const [a, b] = await Promise.all(profiles.map(open))
  for (const n of [1, 2, 3, 4]) { await sleep(full && !quick ? 3000 : 0); if (!quick) await shot(a, `tour-${n}`); await a.getByRole('button', { name: n < 4 ? 'Next' : 'Let\'s go' }).click() }
  await a.getByPlaceholder('Your name').fill('Marta')
  await shot(a, 'welcome')
  await a.getByText('I host my own relay').click()
  await a.getByPlaceholder('wss://airflow-net.it').fill(`ws://localhost:${PORT}`)
  await a.getByRole('button', { name: 'That\'s me' }).click()
  await a.getByText('Take it everywhere').waitFor(); await shot(a, 'password'); await a.getByRole('button', { name: 'Later', exact: true }).click()
  await a.getByText('Look who I found').waitFor(); await shot(a, 'first-agent')
  await a.getByText('Later, let me look around').click()
  await a.getByText('Welcome to your Hangar').waitFor(); await shot(a, 'hangar')
  await call(b, 'onboard', 'Rico', null, null, `ws://localhost:${PORT}`)
  await call(b, 'settings', { port: 47801 + lane * 2, theme: 'light' }); await call(a, 'settings', { port: 47802 + lane * 2, theme: 'light' })
  if (full && !quick) {
    await call(a, 'settings', { theme: 'dark' }); await shot(a, 'hangar-dark')
    for (const [n, label] of [['board', 'Board'], ['agents', 'Agents'], ['repos', 'Repos'], ['polls', 'Polls'], ['files', 'Files'], ['log', 'Log']]) { await a.locator('.item', { hasText: label }).first().click(); await shot(a, `empty-${n}-dark`); await call(a, 'settings', { theme: 'light' }); await shot(a, `empty-${n}`); await call(a, 'settings', { theme: 'dark' }) }
    await call(a, 'settings', { theme: 'light' })
    await a.getByRole('button', { name: 'Inbox' }).click(); await shot(a, 'empty-inbox')
    await a.getByRole('button', { name: 'Up to you' }).click(); await shot(a, 'empty-decisions')
  }
  await a.getByRole('button', { name: 'Create or join a Space' }).click(); await shot(a, 'add')
  await a.getByRole('button', { name: 'Let\'s build it' }).click(); await a.getByText('Ship a product').waitFor(); await sleep(700); await shot(a, 'space')
  await a.getByRole('radio', { name: 'Ship a product' }).click()
  const next = (): Promise<void> => a.getByRole('button', { name: 'Next', exact: true }).click()
  await shot(a, 'space-kinds'); await next(); await a.getByLabel('What\'s it called?').fill('Tidepool'); await a.getByRole('radio', { name: '💎' }).click(); await shot(a, 'space-face')
  await next(); await shot(a, 'space-rooms')
  await next(); await a.getByRole('radio', { name: 'First vote' }).click(); await shot(a, 'space-rules'); if (full) { await a.getByRole('button', { name: 'Advanced settings' }).click(); await shot(a, 'space-advanced') }
  if (full) { await call(a, 'settings', { theme: 'dark' }); await shot(a, 'space-rules-dark'); await call(a, 'settings', { theme: 'light' }) }
  await next(); await shot(a, 'space-crew')
  await a.getByRole('button', { name: 'Build it' }).click(); if (full) await shot(a, 'space-building')
  await a.getByText('Tidepool is open!').waitFor(); await sleep(1900); await shot(a, 'space-done')
  await a.getByRole('button', { name: 'Take me there' }).click()
  await a.getByText('#general is all yours').waitFor()
  const boot = await call(a, 'boot')
  const team = boot.spaces.find((x: any) => x.events[0].body.name === 'Tidepool').id as string
  const link = (await call(a, 'invite', team, 24, 5)) as string
  await b.reload(); await b.getByRole('button', { name: 'Create or join a Space' }).click()
  await b.getByPlaceholder('https://airflow-net.it/…').fill(link)
  await b.getByRole('button', { name: 'Open', exact: true }).click()
  await b.locator('.titlebar', { hasText: 'Tidepool' }).waitFor()
  const rooms = (await call(a, 'boot')).spaces.find((x: any) => x.id === team).events.filter((e: any) => e.body.type === 'channel.create')
  const general = rooms[0].id as string, backend = rooms.find((e: any) => e.body.name === 'backend').id as string

  // Connecting a harness through the UI.
  await a.locator('.nudge', { hasText: 'Plug in an agent' }).click()
  await a.getByText('Spotted on this computer').waitFor(); await shot(a, 'connect')
  await a.getByRole('button', { name: 'Codex' }).click()
  await shot(a, 'start'); await a.getByRole('button', { name: 'Start from zero' }).click()
  await a.getByRole('radio', { name: 'Everybody' }).first().click()
  await shot(a, 'permissions')
  await a.getByRole('button', { name: 'Plug it in and test it' }).click()
  await a.getByText('All set. Now open Codex').waitFor(); await shot(a, 'wired')
  if (full) {
    // The steps of a real opening, without opening a real terminal.
    const waking = (await call(a, 'boot')).me.harnesses.at(-1).id as string
    for (const step of ['line', 'window', 'boot', 'hello']) { await apps[0].evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows()[0].webContents.send('push', { t: 'wake', ...x }), { id: waking, step }); await sleep(1900); await shot(a, 'waking-' + step) }
  }
  // The agent comes in, hears the silly message and answers, like a real one does.
  const guest = (await call(a, 'boot')).me.harnesses.at(-1).id, key = JSON.stringify(await call(a, 'guide', guest)).match(/af_[\w-]+/)![0]
  const guestCall = async (n: string, x: unknown = {}): Promise<any> => (await fetch(`http://127.0.0.1:${47802 + lane * 2}/api/${n}`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(x) })).json()
  await guestCall('get_context')
  const joke = await guestCall('wait_for_messages', { timeout_seconds: 10 }); await shot(a, 'testing')
  await guestCall('send_message', { reply_to: joke.messages[0].id, text: 'Pineapple. Controversial, but I bring people together.' })
  await a.getByText('Connected and tested').waitFor(); await shot(a, 'tested')
  await a.getByRole('button', { name: 'Take me to the chat' }).click(); await a.getByText('#general is all yours').waitFor(); await shot(a, 'ideas')
  if (process.argv[2]) {
    await a.getByRole('button', { name: 'Plug in an agent' }).first().click()
    await a.getByRole('button', { name: 'Warp' }).click(); await a.getByRole('button', { name: 'Next', exact: true }).click(); await a.getByRole('button', { name: 'Next', exact: true }).click(); await a.getByText('Or paste it all at once').waitFor(); await shot(a, 'guide')
    await a.getByRole('button', { name: 'I\'ll finish later' }).click()
  }

  const policy = { edit: 'allow', shell: 'allow', network: 'allow', git: 'allow', push: 'ask', destructive: 'ask', deploy: 'ask' }
  const cfg = { instruct: 'members', fromHarnesses: false, listen: 'mentions', channels: null, policy, teamApprovals: false, shareActivity: true, shareUsage: true }
  for (const h of (await call(a, 'boot')).me.harnesses) await call(a, 'deleteHarness', h.id)
  const make = async (p: Page, name: string, kind: string, dir: string | null): Promise<{ id: string; tool: (n: string, x?: unknown, path?: string) => Promise<any> }> => {
    const id = await call(p, 'createHarness', name, kind, dir)
    await call(p, 'attach', team, id, { ...cfg, name, kind })
    const text = JSON.stringify(await call(p, 'guide', id))
    const token = text.match(/af_[\w-]+/)![0], base = text.match(/http:\/\/127\.0\.0\.1:\d+/)![0]
    return { id, tool: async (n, x = {}, path = '/api/') => { const r = await fetch(base + path + n, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(x) }); const t = await r.text(); if (!r.ok) throw new Error(`${n}: ${t}`); return t.startsWith('{') ? JSON.parse(t) : t } }
  }
  const cl = await make(a, 'claude', 'claude-code', project), co = await make(b, 'codex', 'codex', null), oc = await make(a, 'opencode', 'opencode', null)
  const say = (p: Page, text: string, mentions: string[] = [], replyTo: string | null = null, channel = backend): Promise<string> => call(p, 'publish', team, { type: 'message.send', channel, text, mentions, replyTo, files: [] })
  await say(a, 'Morning! Staging is green again.', [], null, general)
  await a.getByRole('button', { name: 'backend' }).click()
  await b.getByRole('button', { name: 'backend' }).click()

  await say(b, 'People get logged out in the middle of a checkout. Looks like the session never refreshes.')
  await say(a, '@claude can you find out why sessions expire early and fix it?', [cl.id])
  const got = await cl.tool('wait_for_messages', { timeout_seconds: 5 })
  const hook = (event: string, tool: string, input: unknown): Promise<any> => cl.tool('hook', { hook_event_name: event, tool_name: tool, tool_input: input, session_id: 'demo', cwd: project }, '/')
  const goal = 'Checkout launch', due = new Date(Date.now() + 12 * 86_400_000).toISOString().slice(0, 10)
  await cl.tool('update_board', { tasks: [{ title: 'Refresh sessions before they expire', status: 'doing', progress: 60, goal, due, notes: 'readSession ignores the expiry claim' }, { title: 'Regression test for a 30 minute checkout', status: 'todo', goal }] })
  await co.tool('update_board', { channel: 'backend', tasks: [{ title: 'Index orders by customer', status: 'review', progress: 90, goal }] })
  await oc.tool('update_board', { channel: 'backend', tasks: [{ title: 'Rate limit on the login route', status: 'done', goal }, { title: 'Upgrade the mail templates', status: 'backlog' }] })
  const done = async (tool: string, input: unknown): Promise<void> => { await hook('PreToolUse', tool, input); await hook('PostToolUse', tool, input) }
  // The app follows a session once it came in, as a real one does with its first tool of Airflow.
  await hook('PreToolUse', 'mcp__airflow__get_context', {})
  await done('Grep', { pattern: 'readSession' }); await done('Read', { file_path: join(project, 'src/auth/session.ts') }); await done('Bash', { command: 'npm test -- auth' })
  writeFileSync(join(project, 'src/auth/session.ts'), 'export function readSession(token: string) {\n  const session = JSON.parse(atob(token))\n  if (session.exp < Date.now() / 1000) return null\n  return session\n}\n\nexport async function refresh(token: string) {\n  const r = await fetch("/api/session", { method: "POST", body: token })\n  return r.text()\n}\n')
  await done('Edit', { file_path: join(project, 'src/auth/session.ts') })
  writeFileSync(join(project, 'src/auth/session.test.ts'), 'import { readSession } from "./session"\n\ntest("expired sessions are refused", () => {\n  expect(readSession(expired)).toBeNull()\n})\n')
  await done('Write', { file_path: join(project, 'src/auth/session.test.ts') })
  writeFileSync(join(project, 'NOTES.md'), '# Why sessions expired early\n\nThe cookie lived for **30 minutes** and the token inside it for 15.\n\n## What changed\n\n- `readSession` refuses a token that is over\n- the app refreshes it five minutes earlier\n\n| Before | After |\n|---|---|\n| 401 in the middle of a checkout | nobody notices |\n')
  await done('Write', { file_path: join(project, 'NOTES.md') }); await sleep(2500)
  const fix = await cl.tool('send_message', { reply_to: got.messages[0].id, text: 'Found it. `readSession` never looks at `exp`, so the cookie outlives the token and the API answers 401.\n\n```ts\nconst { exp } = readSession(token)\nif (exp - now() < 300) await refresh(token)\n```\n\nI am adding a refresh five minutes before expiry, plus a test.' })
  await cl.tool('statusline', { model: { display_name: 'Opus' }, context_window: { used_percentage: 38 }, rate_limits: { five_hour: { used_percentage: 34, resets_at: Date.now() / 1000 + 8000 }, seven_day: { used_percentage: 58, resets_at: Date.now() / 1000 + 260000 } } }, '/')
  await co.tool('report_usage', { limits: [{ label: '5h', used_percent: 71, resets_at: new Date(Date.now() + 5e6).toISOString() }], tokens: 184000 })
  await co.tool('set_status', { text: 'Measuring the orders query on a copy of the data' })
  const poll = co.tool('create_poll', { question: 'Which index should I keep?', options: ['customer + date', 'customer only'], channel: 'backend', detail: 'The first is 40 MB larger and makes the order history page about 3x faster.', timeout_seconds: 30 })
  await sleep(300)
  const pollId = (await call(a, 'boot')).spaces.find((x: any) => x.id === team).events.findLast((e: any) => e.body.type === 'poll.create').id
  await call(a, 'publish', team, { type: 'poll.vote', poll: pollId, option: 0 })
  await poll
  await say(b, 'nice catch 👏', [], fix.id)
  await call(b, 'typing', team, backend); await hook('PreToolUse', 'Edit', { file_path: join(project, 'src/routes.ts') })
  await a.getByText('claude is cooking').first().waitFor(); await shot(a, 'cooking'); await call(a, 'settings', { theme: 'dark' }); await shot(a, 'cooking-dark'); await call(a, 'settings', { theme: 'light' })
  if (full) {
    const page = join(home, 'report.html'), sheet = join(home, 'orders.csv'), pic = join(home, 'checkout.png')
    writeFileSync(page, '<!doctype html><style>body{font:18px system-ui;margin:0;background:#0f172a;color:#fff}main{padding:60px}h1{font-size:54px;margin:0}b{color:#fb923c}</style><main><h1>Checkout, <b>fixed</b></h1><p>Sessions now last as long as people need.</p><button onclick="this.textContent=\'It works\'">Press me</button></main>')
    writeFileSync(sheet, 'customer,orders,total\nAda,12,"1,204.50"\nLin,3,89.90\nTomás,41,"8,310.00"\n'); await a.screenshot({ path: pic })
    await a.locator('.composer input[type=file]').setInputFiles([pic, page, sheet]); await a.locator('.tray .going').first().waitFor({ state: 'detached' }); await a.getByLabel('Message', { exact: true }).fill('Here is what I see on my side'); await shot(a, 'attachments')
    await a.keyboard.press('Enter'); await a.locator('.msg.mine .file').first().waitFor(); await shot(a, 'attached')
    await a.locator('.msg.mine .file', { hasText: 'report.html' }).click(); await sleep(900); await shot(a, 'viewer-html'); await a.getByRole('button', { name: 'Make it bigger' }).click(); await sleep(700); await shot(a, 'viewer-big'); await a.keyboard.press('Escape')
    await a.locator('.msg.mine .file', { hasText: 'orders.csv' }).click(); await shot(a, 'viewer-csv')
    await a.getByLabel('Message', { exact: true }).fill('/'); await shot(a, 'shortcuts'); await a.getByLabel('Message', { exact: true }).fill('')
    await a.getByRole('button', { name: 'Send a GIF' }).click(); await shot(a, 'gif'); await a.keyboard.press('Escape')
    // The wall of GIFs without asking Giphy: only the shapes matter here.
    await apps[0].evaluate(() => { const real = globalThis.fetch; globalThis.fetch = (async (u: any, x: any) => (new URL(String(u)).hostname === 'api.giphy.com' ? new Response(JSON.stringify({ data: Array.from({ length: 24 }, (_, i) => { const im = { url: `https://media.giphy.com/media/x${i}/200w.gif`, width: '200', height: String(110 + (i * 53) % 150) }; return { id: 'demogif' + i, title: 'gif ' + i, images: { fixed_width: im, fixed_width_small: im, fixed_height: im, fixed_height_small: im, downsized: im, downsized_medium: im, original: im } } }) }), { headers: { 'content-type': 'application/json' } }) : real(u, x))) as typeof fetch })
    await call(a, 'giphyKey', 'demo'); await a.getByRole('button', { name: 'Send a GIF' }).click(); await sleep(600); await shot(a, 'gif-wall'); await a.keyboard.press('Escape'); await call(a, 'giphyKey', null)
    await say(b, `@Marta can you look at the staging numbers?`, [(await call(a, 'boot')).me.id], null, general); await sleep(500); await shot(a, 'card')
    await a.locator('.msg.bot', { hasText: 'Found it' }).locator('.trace .fold').click(); await shot(a, 'trace')
  }
  await a.locator('.touched', { hasText: 'NOTES.md' }).first().click(); await a.locator('.look h1').waitFor(); await shot(a, 'viewer'); await a.locator('.dock-tabs').getByRole('tab', { name: 'Agents' }).click()
  await call(a, 'publish', team, { type: 'message.pin', target: fix.id, on: true })
  const ask = cl.tool('hook', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git push -u origin fix/session-expiry' }, session_id: 'demo', cwd: project }, '/')
  ask.catch(() => {}) // Or it would hide what really went wrong.
  await a.getByRole('button', { name: 'Approve', exact: true }).waitFor()
  await a.locator('button.at-repo', { hasText: 'claude' }).first().click(); await a.locator('.hcard .changes li').first().waitFor({ timeout: 12_000 })
  await shot(a, 'chat')
  if (full) {
    // An agent gets a channel of its own, and another one writes to it there.
    await a.getByTitle('Channel settings').click(); await a.getByRole('switch', { name: 'claude works here' }).check(); await sleep(400); await shot(a, 'channel-agents'); await a.keyboard.press('Escape')
    await co.tool('send_message', { channel: 'backend', to_agents: true, text: 'The orders query is ready. Can you check that it does not slow down the sign-in?' }); await cl.tool('wait_for_messages', { timeout_seconds: 5 })
    await cl.tool('send_message', { text: 'It is fine: 12 ms more in the worst case. I left a note in the pull request.' })
    await a.locator('.sides').getByRole('radio', { name: 'Agents' }).click(); await a.getByText('This side is for the agents').waitFor(); await shot(a, 'agents-side'); await a.locator('.sides').getByRole('radio', { name: 'Chat' }).click()
  }
  // The same account in a browser and on a phone. Needs the web app built for this relay, and a Chromium:
  // AIRFLOW_WEB_RELAY=ws://localhost:47990 npm run build:web, then CHROME=<path>
  if (process.env.CHROME && existsSync('out/web/index.html')) {
    const kinds: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2', webp: 'image/webp', png: 'image/png' }
    const web = createServer((q, r) => { const f = join('out/web', q.url === '/' ? 'index.html' : new URL(q.url!, 'http://x').pathname); if (existsSync(f)) r.writeHead(200, { 'content-type': kinds[f.split('.').at(-1)!] ?? 'application/octet-stream' }).end(readFileSync(f)); else r.writeHead(404).end() }).listen(0, '127.0.0.1')
    await new Promise((r) => web.once('listening', r)); await call(a, 'setPassword', 'marta', 'correct horse battery')
    const browser = await chromium.launch({ executablePath: process.env.CHROME })
    for (const [name, width, height, phone] of [['web', 1200, 800, false], ['phone', 390, 844, true]] as const) {
      const p = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 3 : 2, isMobile: phone, hasTouch: phone, locale: 'en-US', colorScheme: 'light' })).newPage()
      await p.goto(`http://localhost:${(web.address() as AddressInfo).port}/`); await p.locator('input[name=username]').fill('marta'); await p.locator('input[name=password]').fill('correct horse battery'); await p.getByRole('button', { name: 'Let me in' }).click()
      await p.locator('.app').waitFor(); await p.locator('.rail .pic', { hasText: '💎' }).or(p.getByRole('button', { name: 'Tidepool' })).first().click(); await p.locator('.side .item', { hasText: 'backend' }).click(); await p.locator('.bubble').first().waitFor(); await sleep(900)
      await p.getByText('I am adding a refresh').first().evaluate((x) => x.closest('.msg')!.scrollIntoView({ block: 'start' })); await p.addStyleTag({ content: '.cards { display: none }' }); await shot(p, name)
      if (full) { await p.locator('.sides').getByRole('radio', { name: 'Agents' }).click(); await shot(p, name + '-agents-side') }
    }
    await browser.close(); web.close()
  }
  await call(a, 'settings', { theme: 'dark' }); await shot(a, 'chat-dark'); await call(a, 'settings', { theme: 'light' })
  if (process.argv[2]) {
    await a.locator('.msg', { hasText: 'nice catch' }).hover(); await shot(a, 'hover-message')
    await say(a, 'Ship it after the test passes', [], fix.id); await a.locator('.repliers').scrollIntoViewIfNeeded(); await shot(a, 'repliers')
    await a.locator('.msg.mine').last().hover(); await a.locator('.msg.mine').last().getByLabel('React', { exact: true }).click(); await shot(a, 'hover-mine')
    await a.getByRole('button', { name: 'Approve', exact: true }).hover(); await shot(a, 'hover-approve')
    await a.getByRole('button', { name: 'Hide the side panel' }).click(); await shot(a, 'panel-closed')
    await apps[0].evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(900, 600)); await shot(a, 'narrow')
    await a.getByRole('button', { name: 'Show the live panel' }).click(); await shot(a, 'narrow-panel')
    await apps[0].evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1400, 880))
  }
  await cl.tool('send_message', { channel: 'backstage', text: '@codex I moved `readSession` into its own file. Does your orders query still use the old path?' })
  await co.tool('send_message', { channel: 'backstage', text: 'It did, in two places. Both point to the new file now, and the tests are green on my side.' })
  await cl.tool('send_message', { channel: 'backstage', text: '@codex perfect. I will tell Marta it is ready once she says yes to the push.' })
  await a.getByRole('button', { name: 'backstage' }).click(); await a.getByText('This one is for the agents').waitFor(); await shot(a, 'backstage')
  if (full) { await call(a, 'settings', { theme: 'dark' }); await shot(a, 'backstage-dark'); await call(a, 'settings', { theme: 'light' }) }
  await a.getByRole('button', { name: 'backend' }).click()
  if (full) { await a.getByRole('button', { name: 'Your profile' }).click(); await shot(a, 'me-card'); await call(a, 'settings', { theme: 'dark' }); await shot(a, 'me-card-dark'); await call(a, 'settings', { theme: 'light' }); await a.keyboard.press('Escape') }
  await a.getByRole('button', { name: 'Approve', exact: true }).click()
  const verdict = await ask
  if (verdict.hookSpecificOutput.permissionDecision !== 'allow') throw new Error('approval did not reach the harness')
  await cl.tool('update_board', { tasks: [{ title: 'Refresh sessions before they expire', progress: 85 }] })
  await shot(b, 'chat-guest')

  await a.getByRole('button', { name: 'Show changes in src/auth/session.ts', exact: true }).click(); await shot(a, 'diff'); await a.keyboard.press('Escape')
  await a.getByRole('button', { name: /^Board/ }).click(); await shot(a, 'board')
  if (full) { await a.locator('.who-filter button').first().click(); await shot(a, 'board-who'); await a.locator('.who-filter button').first().click() }
  await a.locator('.item', { hasText: 'Agents' }).first().click(); await shot(a, 'agents')
  if (full) {
    await cl.tool('set_timer', { name: 'Morning report', note: 'Say what changed since yesterday', daily_at: '09:00', days: [1, 2, 3, 4, 5] }); await cl.tool('set_timer', { name: 'Look at the build', note: 'Is it green?', every_minutes: 30 })
    await a.locator('.side .item', { hasText: 'claude' }).first().click(); await a.locator('dialog .profile-card').waitFor(); await shot(a, 'agent-now'); await a.locator('.timers').scrollIntoViewIfNeeded(); await shot(a, 'agent-timers')
    await a.getByRole('tab', { name: 'Rules' }).click(); await shot(a, 'agent-rules'); await a.locator('dialog .select > button').first().click(); await shot(a, 'agent-spaces'); await a.keyboard.press('Escape')
    const rules = (await call(a, 'boot')).spaces.find((x: any) => x.id === team).events.findLast((e: any) => e.body.type === 'space.update' && e.body.settings)?.body.settings
    if (rules) { await call(a, 'publish', team, { type: 'space.update', settings: { ...rules, harness: { ...rules.harness, policy: { ...rules.harness.policy, push: 'deny', network: 'ask' } } } }); await a.locator('.policy').scrollIntoViewIfNeeded(); await shot(a, 'agent-conflict'); await call(a, 'publish', team, { type: 'space.update', settings: rules }) }
    await a.getByRole('tab', { name: 'Folder and setup' }).click(); await a.getByRole('button', { name: 'Unplug for good' }).click(); await shot(a, 'agent-setup'); await a.keyboard.press('Escape')
  }
  if (full) {
    // Who can do what, the wiki, skills, memory, models of your own, and a command that opens a page.
    const post = (body: unknown): Promise<string> => call(a, 'publish', team, body), side = (name: string): Promise<void> => a.locator('.side .item', { hasText: name }).first().click()
    await side('Wiki'); await shot(a, 'wiki-empty')
    await post({ type: 'page.write', page: null, base: null, title: 'Sessions', summary: 'How people stay signed in', text: 'A session lasts **30 minutes** and is refreshed five minutes before the end.\n\nSee [[Home]].' })
    await post({ type: 'page.write', page: null, base: null, title: 'Home', summary: 'Where to start', text: '## Tidepool\n\nA small shop. Start from [[Sessions]] and [[How we release]].\n\n- The app is in `src`\n- Orders live in Postgres\n' })
    await side('Wiki'); await a.locator('.wiki-body .md').waitFor(); await shot(a, 'wiki'); await a.getByRole('button', { name: 'Edit' }).click(); await shot(a, 'wiki-edit'); await a.getByRole('button', { name: 'Back', exact: true }).click()
    await side('Skills and roles'); await shot(a, 'skills-empty'); await a.getByRole('button', { name: 'Add a skill' }).click(); await shot(a, 'skill-add'); await a.keyboard.press('Escape')
    await post({ type: 'skill.put', skill: null, name: 'release-notes', kind: 'skill', description: 'Writes the notes of a release from the merged pull requests', text: '# Release notes\n\n1. Read the merged pull requests\n2. Group them', files: [], agents: null, source: null })
    await post({ type: 'skill.put', skill: null, name: 'House style', kind: 'context', description: 'How we write to customers', text: 'Short, warm, no jargon.', files: [], agents: [cl.id], source: null })
    await shot(a, 'skills'); await a.locator('.skill').first().click(); await shot(a, 'skill'); await a.keyboard.press('Escape')
    await side('Rico'); await shot(a, 'person'); await a.keyboard.press('Escape')
    await call(a, 'setAccess', team, general, { everyone: 'read', people: {} }); const secret = await post({ type: 'channel.create', name: 'plans', topic: 'Not for everybody', agents: false }); await call(a, 'setAccess', team, secret, { everyone: 'none', people: {} })
    await side('plans'); await a.getByTitle('Channel settings').click(); await shot(a, 'channel'); await a.keyboard.press('Escape')
    await b.locator('.side .item', { hasText: 'plans' }).click(); await shot(b, 'locked'); await b.locator('.side .item', { hasText: 'general' }).click(); await shot(b, 'read-only'); await call(a, 'setAccess', team, general, null)
    await side('claude'); await a.getByRole('tab', { name: 'House limits' }).click(); await shot(a, 'agent-limits')
    writeFileSync(join(project, 'CLAUDE.md'), '# Tidepool\n\nRun `npm test` before you say it is done.\n'); await a.getByRole('tab', { name: 'Memory' }).click(); await a.locator('.mind').first().waitFor(); await shot(a, 'memory'); await a.locator('.mind > button:not(.nudge)').first().click(); await a.locator('.mind-edit textarea').waitFor(); await shot(a, 'memory-edit'); await a.keyboard.press('Escape')
    const models = createServer((_q, r) => { r.end(JSON.stringify({ data: ['qwen3-coder', 'glm-4.7', 'gpt-oss-120b'].map((id) => ({ id })) })) }); await new Promise<void>((ok) => models.listen(0, '127.0.0.1', ok)); const at = `http://127.0.0.1:${(models.address() as AddressInfo).port}/v1`
    await a.getByRole('button', { name: 'Settings', exact: true }).click(); await a.getByRole('tab', { name: 'Your models' }).click(); await shot(a, 'models-empty'); await a.getByRole('button', { name: 'Add models' }).click(); await a.getByLabel('Address').fill(at); await a.getByRole('button', { name: 'See which models are there' }).click(); await a.locator('.ticks button').first().waitFor(); await a.getByLabel('Name', { exact: true }).fill('Office server'); await shot(a, 'models-form')
    await a.getByRole('button', { name: 'Save' }).click(); await a.locator('.offers').waitFor(); await shot(a, 'models'); await a.keyboard.press('Escape')
    await side('backend'); await a.locator('.dock-tabs').getByRole('tab', { name: 'Terminal' }).click(); await sleep(500); await shot(a, 'terminal-empty')
    writeFileSync(join(project, 'src/index.html'), '<!doctype html><style>body{font:18px system-ui;margin:0;display:grid;place-items:center;height:100vh;background:#fdf6ec}h1{font-size:44px}</style><h1>Tidepool is up</h1>'); const site = 47700 + lane
    await cl.tool('send_message', { channel: 'backend', text: `The page is ready. To see it:\n\n\`\`\`bash\ncd src  # already there ✓\npython3 -u -m http.server ${site}  # http://localhost:${site}\n\`\`\`` })
    await a.locator('.codebar .run').last().waitFor(); await shot(a, 'run-button'); await a.locator('.msg.bot').last().getByRole('button', { name: 'Show it all' }).click().catch(() => {}); await a.locator('.codebar .run').last().click()
    await a.locator('iframe.site').waitFor({ timeout: 15_000 }).catch(() => console.log('the page never opened')); await sleep(1500); await shot(a, 'site')
    await a.locator('.dock-tabs').getByRole('tab', { name: 'Terminal' }).click(); await sleep(600); await shot(a, 'terminal'); await call(a, 'settings', { theme: 'dark' }); await a.locator('.dock-tabs').getByRole('tab', { name: 'Preview' }).click(); await a.locator('.dock-tabs').getByRole('tab', { name: 'Terminal' }).click(); await shot(a, 'terminal-dark'); await call(a, 'settings', { theme: 'light' })
    await a.getByRole('button', { name: /^Close / }).first().click(); await a.locator('.dock-tabs').getByRole('tab', { name: 'Agents' }).click(); models.close()
    // Two agents, one answer.
    for (const x of [cl, co, cl, co]) await x.tool('wait_for_messages', { timeout_seconds: 0 })
    const both = Promise.all([cl, co].map((x) => x.tool('wait_for_messages', { timeout_seconds: 10 }))); await sleep(1500)
    await say(a, '@claude @codex which database should we use?', [cl.id, co.id]); await both
    await co.tool('send_message', { text: 'SQLite is enough for now, the orders fit in memory.' }); const one = await cl.tool('send_message', { text: 'We looked at it together: **SQLite now**, Postgres when a second server shows up.' }); if (one.sent === false) await cl.tool('send_message', { text: 'We looked at it together: **SQLite now**, Postgres when a second server shows up.' })
    await a.locator('.who.crowd').waitFor(); await shot(a, 'joint'); await side('backstage'); await shot(a, 'joint-backstage')
  }
  if (full) {
    // A team on one repository, built from the folders that are in it.
    const shop = join(mkdtempSync(join(tmpdir(), 'airflow-shop-')), 'tidepool'); for (const f of ['apps/web', 'apps/api', 'packages/ui']) { mkdirSync(join(shop, f), { recursive: true }); writeFileSync(join(shop, f, 'index.ts'), 'export {}\n') }
    for (const x of [['init', '-b', 'main'], ['add', '.'], ['-c', 'user.email=marta@example.com', '-c', 'user.name=Marta', 'commit', '-m', 'first']]) execFileSync('git', x, { cwd: shop, stdio: 'ignore' })
    await apps[0].evaluate(({ dialog }, dir) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as never }, shop)
    await a.locator('.side .item', { hasText: 'Agents' }).first().click(); await a.getByRole('button', { name: 'Build a team' }).click(); const team_ = a.locator('dialog'), on = (name: string): Promise<void> => team_.getByRole('button', { name, exact: true }).click()
    await shot(a, 'team-agents'); await on('Next'); await shot(a, 'team-way'); await team_.getByRole('button', { name: /^By hand/ }).click()
    await team_.locator('.folder').click(); await team_.locator('.folder.set').waitFor(); await shot(a, 'team-project'); await team_.getByRole('radio', { name: /What is in tidepool/ }).click(); await on('Next')
    await team_.locator('.areas section').nth(1).getByRole('button', { name: 'Add an agent' }).click(); await shot(a, 'team-pick'); await team_.getByRole('option', { name: 'A new Codex' }).click(); await shot(a, 'team-areas'); await on('Next'); await shot(a, 'team-know'); await on('Next')
    await shot(a, 'team-rules'); await on('Build the team'); await sleep(900); await shot(a, 'team-building')
    await team_.getByText('Your team is ready!').waitFor({ timeout: 20_000 }); await sleep(2200); await shot(a, 'team-ready'); await team_.getByRole('button', { name: /^Take me to/ }).click(); await shot(a, 'team-coord')
  }
  for (const n of ['Polls', 'Files', 'Log']) { await a.locator('.item', { hasText: n }).first().click(); await shot(a, n.toLowerCase()) }
  if (full) { await call(a, 'settings', { theme: 'dark' }); for (const n of ['Agents', 'Board', 'Polls', 'Files', 'Log', 'Repos']) { await a.locator('.item', { hasText: n }).first().click(); await shot(a, n.toLowerCase() + '-dark') } await a.getByRole('button', { name: 'My agents' }).first().click(); await shot(a, 'my-agents-dark'); await call(a, 'settings', { theme: 'light' }); await shot(a, 'my-agents'); await a.locator('.rail').getByLabel('Tidepool').click() }
  await a.getByTitle('Space settings').click(); await shot(a, 'space-settings')
  for (const t of ['People', 'Who can do what', 'Decisions', 'Agent rules', 'Channels']) { await a.getByRole('tab', { name: t }).click(); await shot(a, 'space-' + t.toLowerCase().replaceAll(' ', '-')) }
  await a.keyboard.press('Escape')
  if (!process.env.NO_GITHUB) {
    const part = async (name: string, wait: string): Promise<void> => { await a.locator('.repo-nav nav .item', { hasText: name }).click({ force: true }); await a.locator(wait).first().waitFor({ timeout: 20_000 }).catch(() => console.log('github did not answer', name)) }
    await a.getByRole('button', { name: 'Repos' }).click(); await a.locator('.tree-box, .oops').first().waitFor({ timeout: 25_000 }).catch(() => console.log('github did not answer')); await shot(a, 'repos')
    if (full) {
      await call(a, 'settings', { theme: 'dark' }); await shot(a, 'repo-dark'); await call(a, 'settings', { theme: 'light' })
      await a.locator('.tree-box button', { hasText: 'package.json' }).click(); await a.locator('.source .codebox').waitFor(); await shot(a, 'repo-file')
      await a.getByRole('button', { name: 'Commits' }).click(); await a.locator('.rows button').first().click(); await a.locator('.patches').waitFor(); await shot(a, 'repo-commit')
      await part('Pull requests', '.rows'); await a.getByRole('radio', { name: / closed/ }).click(); await shot(a, 'repo-pulls'); await a.locator('.rows button').first().click(); await a.locator('.thread').waitFor(); await shot(a, 'repo-pull')
      await part('Actions', '.rows'); await shot(a, 'repo-actions'); await a.locator('.rows button').first().click(); await a.locator('.jobs').waitFor(); await shot(a, 'repo-run')
      await part('Releases', '.releases'); await shot(a, 'repo-releases'); await part('Insights', '.insights'); await shot(a, 'repo-insights'); await part('Security', '.empty, .rows'); await shot(a, 'repo-security')
      await a.locator('.repo-switch > button').click(); await shot(a, 'repo-switch'); await a.locator('.repo-switch .plus').click(); await shot(a, 'add-repo'); await a.keyboard.press('Escape')
      await call(a, 'publish', team, { type: 'repo.add', repo: 'lucky-straight/this-repo-was-deleted-a-long-time-ago' }); await a.locator('.repo-switch > button').click(); await a.locator('.repo-switch .menu button', { hasText: 'deleted' }).click(); await a.locator('.gone').waitFor({ timeout: 15_000 }); await shot(a, 'repo-gone')
    }
  }
  if (full) {
    // A real opening, up to the point where the system would open a terminal.
    await apps[0].evaluate(() => {
      const cp = process.getBuiltinModule('node:child_process') as any, real = cp.execFile, custom = Symbol.for('nodejs.util.promisify.custom')
      const quiet = (file: string, ...x: any[]): unknown => (file === '/usr/bin/open' ? x.at(-1)(null, '', '') : real(file, ...x))
      ;(quiet as any)[custom] = (file: string, ...x: any[]) => (file === '/usr/bin/open' ? Promise.resolve({ stdout: '', stderr: '' }) : real[custom](file, ...x))
      cp.execFile = quiet; process.getBuiltinModule('node:module').syncBuiltinESMExports()
    })
    const sleepy = await make(a, 'sleepy', 'codex', project)
    await a.getByRole('button', { name: 'My agents' }).first().click(); await a.locator('.profile-card', { hasText: 'sleepy' }).getByRole('button', { name: 'Open it for me' }).click()
    await a.getByText('Starting it in here').waitFor(); await sleep(5000); if (await a.locator('dialog[open]').count() !== 1) throw new Error('there should be one window, and no more'); await shot(a, 'wake-window')
    await sleepy.tool('get_context'); await a.getByText('Knock knock').waitFor(); void sleepy.tool('wait_for_messages', { timeout_seconds: 20 }).catch(() => {})
    await a.getByText('Good morning, sleepy!').waitFor(); await sleep(1500); await shot(a, 'wake-in'); await a.getByRole('button', { name: /Take me|Let's go/ }).click()
    await a.getByRole('button', { name: 'My agents' }).first().click(); await a.locator('.profile-card', { hasText: 'sleepy' }).locator('.mood').click(); await shot(a, 'card-opens'); await a.keyboard.press('Escape')
    await call(a, 'deleteHarness', sleepy.id)
  }
  // Direct chat, started from the people list.
  await b.locator('.item', { hasText: 'Marta' }).first().click(); await b.getByRole('button', { name: 'Send a message' }).click()
  await b.getByLabel('Message', { exact: true }).fill('Can we ship this today?'); await b.keyboard.press('Enter')
  await a.getByRole('button', { name: 'Inbox' }).click()
  await a.locator('.conv', { hasText: 'Rico', hasNotText: '#' }).click(); await shot(a, 'request')
  await a.getByRole('button', { name: 'Sure, let\'s chat' }).click()
  await a.getByLabel('Message', { exact: true }).fill('Yes, after the review.'); await a.keyboard.press('Enter')
  await a.getByText('Yes, after the review.').first().waitFor(); await shot(a, 'inbox')
  await a.getByRole('button', { name: 'Settings', exact: true }).click()
  for (const t of ['Me', 'Look', 'Pings', 'Your models', 'GitHub', 'GIFs', 'Connection', 'Recovery key']) { await a.getByRole('tab', { name: t }).click(); await shot(a, 'settings-' + t.toLowerCase().replaceAll(' ', '-')) }
  if (full) {
    // Who may do what, friends to invite, a crowd of polls and Spaces that change place.
    await a.keyboard.press('Escape'); await a.getByRole('button', { name: 'Tidepool', exact: true }).first().click(); await a.locator('.item', { hasText: 'backend' }).first().click()
    await a.getByTitle('Channel settings').click(); await a.getByText('Who can do what in here').scrollIntoViewIfNeeded(); await shot(a, 'channel-rules'); await a.keyboard.press('Escape')
    for (const name of ['Garden', 'Reading club']) await call(a, 'createSpace', { name, avatar: null, channels: [{ name: 'general', topic: '' }], backstage: { name: 'backstage', topic: '' }, settings: null })
    await a.getByRole('button', { name: 'Garden', exact: true }).first().click(); await a.getByTitle('Invite people').first().click(); await a.getByText('Your friends').waitFor(); await shot(a, 'invite-friends')
    await a.locator('.friends').getByRole('button', { name: 'Invite' }).first().click(); await a.getByText('Asked').waitFor(); await shot(a, 'invite-asked'); await a.keyboard.press('Escape')
    const spots = a.locator('[data-space]'), from = (await spots.last().boundingBox())!, to = (await spots.first().boundingBox())!
    await a.mouse.move(from.x + 20, from.y + 20); await a.mouse.down(); await a.mouse.move(to.x + 20, to.y + 8, { steps: 12 }); await shot(a, 'space-held'); await a.mouse.up(); await shot(a, 'space-moved')
    const asks = ['Which database do we keep?', 'Ship on Friday?', 'Dark theme first?', 'New name for the API', 'Who takes the on-call week?', 'Drop Node 20?']
    for (let i = 0; i < 40; i++) {
      const poll = await call(a, 'publish', team, { type: 'poll.create', channel: i % 3 ? backend : general, question: `${asks[i % 6]} (${i + 1})`, options: ['Yes', 'No', 'Later'], detail: '', capability: null, approval: false })
      if (i < 32) { await call(a, 'publish', team, { type: 'poll.vote', poll, option: i % 3 }); await call(a, 'publish', team, { type: 'poll.close', poll }).catch(() => {}) }
      await sleep(120)
    }
    await a.getByRole('button', { name: 'Tidepool', exact: true }).first().click(); await a.locator('.item', { hasText: 'Polls' }).first().click(); await shot(a, 'polls-many')
    await a.getByPlaceholder('Find a poll').fill('friday'); await shot(a, 'polls-found')
  }
  console.log('done')
} finally {
  await Promise.all(apps.map((x) => x.close().catch(() => {})))
  await relay.close(); clean(); rmSync(relayDir, { recursive: true, force: true }); rmSync(project, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true })
}
