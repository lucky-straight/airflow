// Takes the pictures of the guide on the website: one copy of the app, a local relay, a home folder of its own, invented agents that do nothing.
// With a folder it saves every screen there. Without one it updates only the published pictures.
// Usage: npm run build && node scripts/guide.ts [folder]     DARK=1 for the dark look, SHOW=it for another language
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { _electron, type Page } from 'playwright-core'
import electron from 'electron'
import { startRelay } from '../relay/server.ts'

const published = ['add', 'team-1', 'team-2', 'team-3', 'team-4', 'team-5', 'team-6', 'team-7', 'chats', 'start', 'agent', 'groups', 'agents', 'agents-pick', 'free', 'team-add', 'boss', 'team-remove', 'group', 'skills', 'wiki', 'secrets', 'secret', 'memory']
const out = process.argv[2] ?? 'docs/images', PORT = 47985, PROFILE = 'demo-guide'
mkdirSync(out, { recursive: true })
const root = realpathSync(mkdtempSync(join(tmpdir(), 'airflow-guide-'))), home = join(root, 'home'), project = join(root, 'tidepool')
const put = (path: string, text: string, mode = 0o644): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); chmodSync(path, mode) }
for (const name of ['claude', 'codex', 'opencode', 'goose', 'hermes']) put(join(home, '.local/bin', name), '#!/bin/sh\nexit 0\n', 0o755)
put(join(home, '.hermes/config.yaml'), 'model:\n  default: x\n'); put(join(home, '.config/goose/config.yaml'), 'GOOSE_MODEL: x\n')
const chats = [['Move the cart to the new API', 'tidepool', 'claude-vscode'], ['Why do sessions expire early?', 'tidepool', 'cli'], ['Release notes for 2.4', 'tidepool', 'claude-desktop'], ['Tidy up the design tokens', 'website', 'claude-vscode'], ['Load test of the search', 'search-lab', 'cli']]
chats.forEach(([title, folder, from], i) => put(join(home, `.claude/projects/-code-${folder}/0000000${i}-0000-4000-8000-000000000000.jsonl`), [{ type: 'user', cwd: join(root, folder), entrypoint: from }, { type: 'ai-title', aiTitle: title }].map((x) => JSON.stringify(x)).join('\n') + '\n'))
for (const f of ['website/index.html', 'search-lab/run.sh']) put(join(root, f), '\n')
for (const f of ['web/package.json', 'api/package.json', 'docs/index.md']) put(join(project, f), '{}\n')
const git = (...a: string[]): void => { execFileSync('git', ['-C', project, '-c', 'user.name=demo', '-c', 'user.email=demo@example.com', ...a]) }
git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-qm', 'start')

const relay = await startRelay({ port: PORT, dataDir: join(root, 'relay'), origin: `ws://localhost:${PORT}` })
const mine = join(process.platform === 'darwin' ? join(homedir(), 'Library/Application Support') : process.env.APPDATA!, `Airflow-${PROFILE}`)
rmSync(mine, { recursive: true, force: true })
const { CLAUDE_CONFIG_DIR: _, ...env } = process.env
const app = await _electron.launch({ executablePath: electron as unknown as string, args: ['.', '--use-mock-keychain', '--force-device-scale-factor=2', '-AppleLanguages', '(en)', '--lang=en-US'], env: { ...env, AIRFLOW_PROFILE: PROFILE, AIRFLOW_HIDDEN: '1', AIRFLOW_HOME: home, PATH: ['/usr/bin', '/bin'].join(delimiter) } as Record<string, string> })
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
try {
  const p: Page = await app.firstWindow()
  p.setDefaultTimeout(8000); p.on('pageerror', (e) => console.log('PAGE ERROR', e.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 820))
  const call = async (name: string, ...args: unknown[]): Promise<any> => { const r = (await p.evaluate(([n, a]) => window.airflow.call(n as string, ...(a as unknown[])), [name, args] as const)) as { ok?: any; error?: string }; if (r.error) throw new Error(`${name}: ${r.error}`); return r.ok }
  const shot = async (name: string): Promise<void> => { if (!process.argv[2] && !published.includes(name)) return; if (process.env.SHOW) await call('settings', { language: process.env.SHOW }); await sleep(700); await p.evaluate((dir) => { const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (walk.nextNode()) { const n = walk.currentNode as Text; if (n.data.includes(dir)) n.data = n.data.replaceAll(dir, '~/code') } }, root); await p.screenshot({ path: join(out, `guide-${name}.png`) }); console.log('shot', name); if (process.env.SHOW) await call('settings', { language: 'en' }) }
  const press = (name: string | RegExp, role: 'button' | 'radio' | 'checkbox' = 'button'): Promise<void> => p.getByRole(role, { name, ...(typeof name === 'string' ? { exact: true } : {}) }).first().click()
  await call('onboard', 'Marta', null, null, `ws://localhost:${PORT}`)
  await call('settings', { port: 47985 + 20, theme: process.env.DARK ? 'dark' : 'light' })
  const space = await call('createSpace', { name: 'Tidepool', avatar: null, channels: [{ name: 'general', topic: '' }], backstage: { name: 'backstage', topic: '' }, settings: null }) as string
  const post = (body: unknown): Promise<string> => call('publish', space, body)
  for (const [name, topic, group] of [['support', 'What customers write to us', 'Customers'], ['feedback', 'Ideas from the shop', 'Customers']]) await post({ type: 'channel.create', name, topic, group })
  await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog }, project)
  await p.reload(); await p.getByRole('button', { name: 'Tidepool' }).first().click()
  await p.locator('.item', { hasText: 'Agents' }).first().click(); await shot('empty')
  await press('Plug in an agent'); await p.getByText('Spotted on this computer').waitFor(); await shot('add')
  await press(/^Claude Code/); await p.getByText('Move the cart to the new API').waitFor(); await shot('start'); await p.getByText('Move the cart to the new API').click(); await shot('start-picked'); await press('Next'); await shot('rules'); await press('Back'); await press('Back')
  await p.getByText('A team of agents', { exact: true }).click()
  for (const k of [/OpenCode/, /Hermes/]) await press(k, 'checkbox'); await shot('team-1'); await press('Next'); await shot('team-2')
  // By hand first, up to the last step, then back to choose the chats.
  await press(/^By hand/); await p.locator('.folder').click(); await p.locator('.folder.set').waitFor(); await p.getByRole('radio', { name: /App or site/ }).click(); await shot('team-5'); await press('Next'); await shot('team-6'); await press('Next')
  await press('Pick a chat'); await p.getByText('Move the cart to the new API').waitFor(); await shot('chats'); await p.getByText('Move the cart to the new API').click()
  await p.getByLabel('For the whole team').fill('Tidepool sells gear for divers. The new cart is half done, on the branch cart-2. Do not touch the payments yet.'); await shot('team-7'); await press('Next'); await shot('team-rules')
  for (let i = 0; i < 4; i++) await press('Back')
  await press(/^From chats I already had/); for (const x of ['Move the cart to the new API', 'Why do sessions expire early?', 'Tidy up the design tokens']) await p.getByRole('checkbox', { name: x }).click(); await shot('team-3'); await press('Next'); await p.getByText('Who coordinates?').waitFor(); await shot('team-4')
  await press('House rules'); await shot('team-meet-rules'); await press('House rules'); await press('Build the team')
  await p.getByText('Your team is ready!').waitFor({ timeout: 40_000 }); await shot('team-ready'); await press(/^Take me to/)
  for (const [name, kind] of [['scout', 'goose'], ['pixel', 'codex']]) { const id = await call('createHarness', name, kind, null); await call('attach', space, id, { name, kind, instruct: 'owner', fromHarnesses: false, listen: 'mentions', channels: null, policy: { edit: 'allow', shell: 'allow', network: 'allow', git: 'allow', push: 'ask', destructive: 'ask', deploy: 'ask' }, teamApprovals: false, shareActivity: true, shareUsage: true }) }
  await shot('groups')
  await p.locator('.item', { hasText: 'Agents' }).first().click(); await shot('agents'); await p.locator('.squad').getByRole('button', { name: /^Freedom/ }).click(); await shot('free'); await press('Never mind'); await p.locator('.squad-head').click(); await shot('agents-open'); await press('Select'); for (const b of await p.locator('.pick > button').all()) await b.click(); await shot('agents-pick'); await press('Done')
  await press('Add an agent'); await p.getByText('Who joins?').first().waitFor(); await p.getByPlaceholder('tests', { exact: true }).fill('tests'); await p.getByPlaceholder('Tests, and bugs').fill('Tests, and bugs you can make happen again'); await p.locator('.folder.set').waitFor(); await shot('team-add')
  await press('Add it to the team'); await p.getByText('One more in the team!').waitFor({ timeout: 20_000 }); await shot('team-added'); await press('Close')
  await p.locator('button.team').click(); await p.getByRole('tab', { name: 'Who can do what' }).click(); await p.getByRole('button', { name: /^Boss your agents around/ }).scrollIntoViewIfNeeded(); await shot('boss'); await press(/^Boss your agents around/); await shot('boss-window'); await press('Never mind'); await press('Close')
  await press('Remove the team tidepool'); await shot('team-remove'); await press('Never mind')
  await p.locator('.item', { hasText: 'Skills and roles' }).click(); await shot('skills'); await press('Select'); await press('Select all'); await shot('skills-pick'); await press('Done')
  await p.locator('section h2', { hasText: 'Customers' }).hover(); await shot('heading'); await press('Change the group Customers'); await shot('group'); await press('Close')
  await press('New channel'); await shot('channel'); await press('Close')
  await post({ type: 'page.write', page: null, base: null, title: 'Sessions', summary: 'How people stay signed in', text: 'A session lasts **30 minutes** and is refreshed five minutes before the end.\n\nSee [[Home]].' })
  await post({ type: 'page.write', page: null, base: null, title: 'Home', summary: 'Where to start', text: '## Tidepool\n\nGear for divers. Start from [[Sessions]].\n\n- The site is in `web`, the server in `api`\n- Orders live in Postgres\n- Payments change only after a review by two people\n' })
  await p.locator('.side .item', { hasText: 'Wiki' }).first().click(); await p.getByText('Home', { exact: true }).first().click(); await shot('wiki'); await p.locator('.side .item', { hasText: 'Skills and roles' }).first().click()
  const who = (await call('boot')).me.harnesses as { id: string }[]
  await call('saveSecret', { id: null, name: 'GITHUB_TOKEN', note: 'To push to our repos', value: 'not-a-real-one', agents: who.slice(0, 3).map((h) => h.id) }); await call('saveSecret', { id: null, name: 'STAGING_DB', note: 'The database of the test site', value: 'not-a-real-one', agents: who.slice(1, 2).map((h) => h.id) })
  await press('Settings'); await p.getByRole('tab', { name: 'Secrets' }).click(); await shot('secrets'); await press('Add a secret'); await shot('secret'); await press('Close')
  await p.locator('section', { hasText: 'Agents' }).locator('.item', { hasText: 'coord' }).last().click(); await p.getByRole('tab', { name: 'Memory' }).click(); await shot('memory'); await press('Close'); await p.locator('section', { hasText: 'Agents' }).locator('.item', { hasText: 'pixel' }).last().click(); await shot('agent')
} catch (e) { console.log(String(e).slice(0, 1500)); await (await app.firstWindow()).screenshot({ path: join(process.argv[2] ?? tmpdir(), 'guide-failed.png') }); process.exitCode = 1 } finally {
  await app.close(); await relay.close(); for (const d of [mine, root]) rmSync(d, { recursive: true, force: true })
}
