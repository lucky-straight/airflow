// The terminals of the side panel. They live outside React, so that moving around the app never loses what they show.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { FolderOpen, Globe, Plug, Plus, SquareTerminal, X } from 'lucide-react'
import type { Terminal } from '@xterm/xterm'
import type { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { localUrl, ready } from '../../../shared/commands.ts'
import type { SpaceState } from '../../../shared/reducer.ts'
import { t } from '../../../shared/i18n.ts'
import { act, call, changed, isMine, openSite, setDock, store, toast, useStore } from '../store.ts'
import { Scene } from './art.tsx'
import { Button, Empty } from './ui.tsx'

interface Term { id: string; name: string; dir: string; x: Terminal; fit: FitAddon; el: HTMLElement; /** The command it was opened for. */ key: string; url: string | null; alive: boolean; /** Whose it is, when an agent runs in it. */ agent?: string; /** Where it is shown. The last one has it. */ homes: (() => void)[]; tail: string; onData: (() => void) | null }
const terms = new Map<string, Term>()
/** What arrives before the terminal is on this side. */
const early = new Map<string, string>()
let current = ''

const css = (name: string): string => { const i = document.createElement('i'); i.style.color = `var(${name})`; document.body.append(i); const c = getComputedStyle(i).color; i.remove(); return c }
const colours = (): object => ({ background: css('--side'), foreground: css('--text'), cursor: css('--orange'), cursorAccent: css('--side'), selectionBackground: css('--line2'), black: '#3b3a37', brightBlack: css('--dim'), white: css('--mid'), brightWhite: css('--text'), red: css('--red'), brightRed: css('--red'), green: css('--green'), brightGreen: css('--green'), blue: css('--blue'), brightBlue: css('--blue'), yellow: css('--orange'), brightYellow: css('--orange'), magenta: css('--pink'), brightMagenta: css('--pink'), cyan: css('--blue'), brightCyan: css('--blue') })

export function terminalSaid(id: string, data: string | null): void {
  const x = terms.get(id)
  if (!x) { if (data) early.set(id, (early.get(id) ?? '') + data); return }
  if (data === null) { x.alive = false; x.x.write(`\r\n\x1b[2m${t('It closed')}\x1b[0m\r\n`); changed(); return }
  x.x.write(data); x.onData?.()
  if (x.url || x.agent) return
  // An address can arrive in two pieces.
  x.tail = (x.tail + data).slice(-600)
  const url = localUrl(x.tail)
  // Wait for the end of the line, otherwise the port could still be growing.
  if (url && /[\s\x1b][^]*$/.test(x.tail.slice(x.tail.search(/https?:\/\//)))) { x.url = url; if (x.key) openSite(url); changed() }
}
async function open(agent: string | null, pick: boolean, key = ''): Promise<Term | null> {
  const x = await make(() => call<{ id: string; dir: string } | null>('openTerminal', agent, pick), key)
  if (x) setDock('terminal')
  return x
}
/** The terminal that an agent runs in. Looking does not disturb it. */
async function look(agent: string): Promise<Term | null> {
  const old = [...terms.values()].find((x) => x.agent === agent)
  if (old?.alive) { current = old.id; return old }
  if (old) close(old)
  const name = store.me!.harnesses.find((h) => h.id === agent)?.name ?? ''
  return make(async () => { const got = await call<{ id: string; tail: string } | null>('watchAgent', agent); return got && { ...got, dir: name } }, '', agent)
}
export async function showAgent(agent: string): Promise<void> { if (await look(agent)) setDock('terminal'); else toast('It is closed, so there is nothing to see') }
async function make(ask: () => Promise<{ id: string; dir: string; tail?: string } | null>, key: string, agent?: string): Promise<Term | null> {
  const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')])
  const got = await ask()
  if (!got) return null
  const el = document.createElement('div'), fit = new FitAddon()
  el.className = 'term'
  // The one place with a fixed-width font: a terminal is a grid, and programs draw on it.
  const x = new Terminal({ fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12.5, lineHeight: 1.25, cursorBlink: true, scrollback: 5000, theme: colours(), minimumContrastRatio: 4.5, linkHandler: null })
  x.loadAddon(fit)
  x.onData((d) => void call('writeTerminal', got.id, d).catch(() => {}))
  x.onResize(({ cols, rows }) => void call('sizeTerminal', got.id, cols, rows).catch(() => {}))
  const term: Term = { id: got.id, name: got.dir, dir: got.dir, x, fit, el, key, url: null, alive: true, agent, homes: [], tail: '', onData: null }
  terms.set(got.id, term); current = got.id
  const said = (got.tail ?? '') + (early.get(got.id) ?? ''); early.delete(got.id)
  if (said) terminalSaid(got.id, said)
  return term
}
function close(x: Term): void {
  if (x.alive) void call(x.agent ? 'leaveAgent' : 'closeTerminal', x.agent ?? x.id).catch(() => {})
  x.x.dispose(); terms.delete(x.id); early.delete(x.id)
  if (current === x.id) current = [...terms.keys()].at(-1) ?? ''
  changed()
}
/** The prompt is there when the shell has been quiet for a moment. */
const settled = (x: Term): Promise<void> => new Promise((ok) => {
  let timer = setTimeout(done, 2500)
  function done(): void { clearTimeout(timer); x.onData = null; ok() }
  const wait = (): void => { clearTimeout(timer); timer = setTimeout(done, 220) }
  x.onData = wait
  if (x.x.buffer.active.length > 0 && x.tail) wait()
})
/** Where the commands of a message make sense: the folder of its agent, or the one of yours that works on the same repository. */
function placeFor(s: SpaceState, author: string): string | null {
  const mine = store.me!.harnesses.filter((h) => h.dir)
  if (mine.some((h) => h.id === author)) return author
  const here = mine.filter((h) => s.harnesses[h.id]?.active), repo = s.harnesses[author]?.repo
  return (here.find((h) => repo && s.harnesses[h.id].repo === repo) ?? (s.harnesses[author] ? undefined : here[0]))?.id ?? null
}
/** Runs what somebody wrote. Only a person gets here, by pressing a button. What comes from others waits for one more Enter. */
export async function runCommand(s: SpaceState, author: string, text: string, seen: boolean): Promise<void> {
  const trusted = seen && (isMine(author) || isMine(s.harnesses[author]?.owner ?? '')), command = ready(text, store.me!.platform === 'win32')
  if (!command) return
  const at = placeFor(s, author), key = `${at}\n${command}`
  for (const x of terms.values()) if (x.key === key) close(x)
  const x = await open(at, !at, key)
  if (!x) return
  await settled(x)
  x.name = command.split(/ && |; |\n/).at(-1)!.slice(0, 40)
  x.x.paste(command); x.x.focus()
  if (trusted) x.x.input('\r'); else toast('Have a look, then press Enter to run it')
  changed()
}
/** Shows a terminal. It is one element that moves: when a second place that shows it closes, it goes back to the first. */
function Screen({ x }: { x: Term }): ReactNode {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const at = box.current!
    const size = (): void => { if (at.contains(x.el) && at.clientWidth > 60 && at.clientHeight > 40) x.fit.fit() }
    const settle = (): void => { at.replaceChildren(x.el); x.x.options.theme = colours(); if (!x.x.element) x.x.open(x.el); size(); x.x.focus() }
    x.homes.push(settle); settle()
    const o = new ResizeObserver(size); o.observe(at)
    return () => { o.disconnect(); const last = x.homes.at(-1) === settle; x.homes = x.homes.filter((y) => y !== settle); if (last) x.homes.at(-1)?.() }
  }, [x])
  return <div className="term-box" ref={box} />
}
/** The terminal of an agent, next to what is said about it. */
export function AgentScreen({ agent }: { agent: string }): ReactNode {
  const [x, setX] = useState<Term | null>(null)
  useEffect(() => {
    let mine: Term | null = null, over = false
    const had = [...terms.values()].some((y) => y.agent === agent)
    void look(agent).then((y) => { mine = y; if (over) { if (y && !had) close(y) } else setX(y) }, () => {})
    // It goes away with this place, unless the side panel had it before.
    return () => { over = true; if (mine && !had) close(mine) }
  }, [agent])
  return x ? <div className="agent-screen"><Screen x={x} /></div> : null
}
export function Terminals(): ReactNode {
  useStore()
  const x = terms.get(current), [, tick] = useState(0)
  const agents = store.me!.harnesses.filter((h) => h.dir)
  const start = (agent: string | null, pick = false): Promise<unknown> => open(agent, pick).then(() => tick((n) => n + 1))
  if (!x) return <Empty small art={<Scene name="terminal" width={190} />} title={t('Type away')}><p>{t('A terminal of your own, right next to the chat. Agents can\'t touch it. To see the one an agent runs in, open the agent.')}</p><div className="starts">{agents.slice(0, 4).map((h) => <Button key={h.id} run={() => start(h.id)}><FolderOpen size={14} />{t('In the folder of {name}', { name: h.name })}</Button>)}<Button run={() => start(null, true)}><Plus size={14} />{t('In another folder')}</Button></div></Empty>
  return (
    <div className="terms"><div className="term-tabs" role="tablist" aria-label={t('Terminals')}>{[...terms.values()].map((y) => <span key={y.id} className={y === x ? 'on' : ''}><button role="tab" aria-selected={y === x} title={y.dir} onClick={() => { current = y.id; changed() }}>{y.agent ? <Plug size={14} /> : <SquareTerminal size={14} />}<span>{y.name}</span></button><button className="icon small" title={t('Close it')} aria-label={t('Close {name}', { name: y.name })} onClick={() => close(y)}><X size={13} /></button></span>)}
      <button className="icon small" title={t('New terminal')} aria-label={t('New terminal')} onClick={() => void act(start(agents.find((h) => h.dir?.endsWith(x.dir))?.id ?? null, !agents.length))}><Plus size={15} /></button><span className="grow" />
      {x.url && <button className="button small" title={x.url} onClick={() => openSite(x.url!)}><Globe size={13} />{t('Open the page')}</button>}</div>
      <Screen key={x.id} x={x} /></div>
  )
}
