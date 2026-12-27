// The panel on the right: agents at work, something to look at, and a terminal.
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { ExternalLink, Eye, Maximize2, PanelRightClose, Plug, RotateCw, SquareTerminal } from 'lucide-react'
import { tidyLocal } from '../../../shared/commands.ts'
import type { SpaceState } from '../../../shared/reducer.ts'
import { t } from '../../../shared/i18n.ts'
import { act, call, openSite, pref, prefText, setDock, setPref, setPrefText, show, toast, useStore, WEB } from '../store.ts'
import { Scene } from './art.tsx'
import { LivePanel } from './harness.tsx'
import { Empty } from './ui.tsx'
import { Look, LookTools } from './viewer.tsx'

let Terms: ComponentType | null = null
const load = (): Promise<unknown> => import('./terminal.tsx').then((m) => { Terms = m.Terminals })
function TerminalTab(): ReactNode {
  const [, tick] = useState(0)
  useEffect(() => { if (!Terms) void load().then(() => tick(1)) }, [])
  return Terms ? <Terms /> : null
}
const WIDE = 480, MIN = 356
/** The chat keeps at least 420 pixels. Below 1120 the panel lies on top of it, and the lists stay in sight. */
const most = (): number => Math.max(MIN, Math.min(960, window.innerWidth - (window.innerWidth > 1120 ? 324 + 420 : 324 + 60)))
export function Dock({ s, channel }: { s: SpaceState | null; channel: string | null }): ReactNode {
  const { dock, look } = useStore()
  const chat = !!s && !!channel, tab = dock ?? 'agents', open = dock !== null || (chat && pref('live', window.innerWidth > 1180))
  const [width, setWidth] = useState(() => Number(prefText('dock-width', String(WIDE)))), [pull, setPull] = useState(false)
  const wide = tab !== 'agents', fit = (w: number): number => Math.min(Math.max(w, MIN), most()), size = wide ? fit(width) : MIN
  const [, resized] = useState(0)
  useEffect(() => { const f = (): void => resized(window.innerWidth); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, [])
  const drag = (e: React.PointerEvent): void => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setPull(true) }
  const to = (w: number): void => { const next = fit(w); setWidth(next); setPrefText('dock-width', String(Math.round(next))) }
  const tabs = [...(chat ? [['agents', t('Agents'), <Plug key="a" size={15} />] as const] : []), ['preview', t('Preview'), <Eye key="p" size={15} />] as const, ...(WEB ? [] : [['terminal', t('Terminal'), <SquareTerminal key="t" size={15} />] as const])]
  // What was open stays alive for as long as the panel slides away.
  return (
    <aside className={`panel ${open ? 'open' : ''} ${pull ? 'pull' : ''}`} inert={!open} aria-label={t('Side panel')} style={{ '--w': `${size}px` } as React.CSSProperties}>
      {wide && open && <div className="grip" role="separator" aria-orientation="vertical" aria-label={t('Width of the panel')} aria-valuenow={size} aria-valuemin={MIN} aria-valuemax={most()} tabIndex={0} onPointerDown={drag} onPointerMove={(e) => { if (pull) to(window.innerWidth - e.clientX) }} onPointerUp={() => setPull(false)} onPointerCancel={() => setPull(false)} onDoubleClick={() => to(WIDE)} onKeyDown={(e) => { if (e.key === 'ArrowLeft') to(size + 24); if (e.key === 'ArrowRight') to(size - 24) }} />}
      <div className="panel-in">
        <header className="top"><div className="dock-tabs" role="tablist" aria-label={t('Side panel')}>{tabs.map(([k, label, icon]) => <button key={k} role="tab" aria-selected={tab === k} title={label} onClick={() => { if (k === 'agents') { setPref('live', true); setDock(null) } else setDock(k) }}>{icon}<span>{label}</span></button>)}</div><span className="grow" />
          {tab === 'preview' && look && 'v' in look && <button className="icon" title={t('Make it bigger')} aria-label={t('Make it bigger')} onClick={() => show({ viewer: look.v })}><Maximize2 size={16} /></button>}
          <button className="icon" title={t('Hide this')} aria-label={t('Hide the side panel')} onClick={() => { setPref('live', false); setDock(null) }}><PanelRightClose size={17} /></button></header>
        {tab === 'agents' ? chat && <LivePanel s={s} channel={channel} /> : tab === 'preview' ? <Preview pulling={pull} /> : <TerminalTab />}
      </div></aside>
  )
}
function Preview({ pulling }: { pulling: boolean }): ReactNode {
  const { look } = useStore()
  if (look && 'v' in look) return <div className="look" key={look.v.name + ('path' in look.v ? look.v.path : look.v.ref.blob)}><p className="look-name cut-line" title={'path' in look.v ? look.v.path : look.v.name}>{look.v.name}</p><Look v={look.v} side /><footer><LookTools v={look.v} /></footer></div>
  if (WEB) return <Empty small art={<Scene name="preview" width={190} />} title={t('Nothing to look at yet')}><p>{t('Files that agents send open here.')}</p></Empty>
  return <Site key={look?.url} url={look?.url ?? null} pulling={pulling} />
}
/** Something that runs on this computer, like the page that an agent just built. */
function Site({ url, pulling }: { url: string | null; pulling: boolean }): ReactNode {
  const [text, setText] = useState(url ?? ''), [turn, setTurn] = useState(0), box = useRef<HTMLInputElement>(null)
  return (
    <div className="look"><form className="address" onSubmit={(e) => { e.preventDefault(); const to = tidyLocal(text); if (!to) { toast('Only pages on this computer open in here, like localhost:5173', true); return } if (to === url) setTurn(turn + 1); else openSite(to) }}>
      <button type="button" className="icon" disabled={!url} title={t('Load it again')} aria-label={t('Load it again')} onClick={() => setTurn(turn + 1)}><RotateCw size={15} /></button>
      <input ref={box} value={text} placeholder="localhost:5173" aria-label={t('Address')} spellCheck={false} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} />
      <button type="button" className="icon" disabled={!url} title={t('Open in the browser')} aria-label={t('Open in the browser')} onClick={() => void act(call('openLocal', url))}><ExternalLink size={15} /></button></form>
      {url ? <iframe key={turn} className={`site ${pulling ? 'still' : ''}`} src={url} title={t('Preview')} sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-downloads" referrerPolicy="no-referrer" />
        : <Empty small art={<Scene name="preview" width={190} />} title={t('Nothing to look at yet')}><p>{t('Files that agents send open here. So do sites that run on your computer: press Run on a command, or type the address.')}</p></Empty>}</div>
  )
}
