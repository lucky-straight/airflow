import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Check, ChevronDown, Copy, ExternalLink, GripVertical, ListChecks, Maximize2, Minimize2, Minus, Play, Plus, Search, Trash2, X } from 'lucide-react'
import type { SpaceState } from '../../../shared/reducer.ts'
import type { HarnessLive } from '../../../shared/events.ts'
import { plural, t } from '../../../shared/i18n.ts'
import { act, aroundOf, call, isMine, store, toast, WEB } from '../store.ts'

const logos = import.meta.glob<string>('../assets/harness/*.webp', { eager: true, query: '?url', import: 'default' })
export const Logo = ({ kind, size = 28 }: { kind: string; size?: number }): ReactNode => {
  const src = logos[`../assets/harness/${kind}.webp`]
  return <span className="logo" style={{ width: size, height: size, borderRadius: size * 0.28, fontSize: size * 0.42 }}>{src ? <img src={src} alt="" width={size} height={size} decoding="async" draggable={false} /> : <b>{kind.slice(0, 1).toUpperCase()}</b>}</span>
}

export const ROLE: Record<string, string> = { owner: 'Owner', admin: 'Admin', moderator: 'Moderator', member: 'Member', guest: 'Guest' }
const TINTS = ['#f6c9c9', '#c9dcf6', '#f8dfae', '#cfe8cf', '#dccff3', '#f7cfe3', '#c8e9ea', '#f5d3b8']
/** A small drawn face, always the same for the same key. */
export function Face({ id, avatar, size = 28 }: { id: string; avatar?: string | null; size?: number }): ReactNode {
  const box = { width: size, height: size, borderRadius: size * 0.28 }
  if (avatar) return <img className="face" src={avatar} alt="" style={box} decoding="async" draggable={false} />
  let h = 2166136261
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0
  const pick = (n: number, shift: number): number => (h >>> shift) % n
  const hair = [
    'M10 17c-1-9 5-12 10-12s11 3 10 12c-2-4-4-5-6-5-4 1-9 1-14 5Z', 'M9 20C7 8 14 4 21 5s11 6 10 15l-2-6c-5 1-11 0-15-3l-3 3Z',
    'M9 26C6 10 13 4 20 4s14 6 11 22l-3-1V15c-6 0-12-1-15-4l-1 14Z', 'M10 16c0-7 4-10 10-10s10 3 10 10H10Zm-3 0h26v2H7Z', 'M12 13c1-5 4-7 8-7s7 2 8 7c-5-2-11-2-16 0Z'
  ][pick(5, 3)]
  return (
    <svg className="face" viewBox="0 0 40 40" style={{ ...box, background: TINTS[pick(TINTS.length, 0)] }} aria-hidden>
      <path d="M6 41c0-8 6-11 14-11s14 3 14 11Z" fill={['#1f1f1f', '#3b5bdb', '#e8590c', '#f2b705', '#2b8a3e'][pick(5, 12)]} />
      <path d="M17 26h6v6c-2 2-4 2-6 0Z" fill="#fff" stroke="#1f1f1f" strokeWidth="1.3" />
      <ellipse cx="20" cy="19" rx="8.6" ry="10" fill="#fff" stroke="#1f1f1f" strokeWidth="1.3" />
      <path d={hair} fill="#1f1f1f" />
      {pick(3, 7) === 0
        ? <g fill="none" stroke="#1f1f1f" strokeWidth="1.3"><circle cx="16.3" cy="19.5" r="2.8" /><circle cx="23.7" cy="19.5" r="2.8" /><path d="M19.1 19.5h1.8" /></g>
        : <g fill="#1f1f1f"><circle cx="16.6" cy="19.5" r="1.1" /><circle cx="23.4" cy="19.5" r="1.1" /></g>}
      <path d={['M17 24.4q3 2 6 0', 'M17.5 24.8h5', 'M17 24q3 3 6 0Z'][pick(3, 9)]} fill="none" stroke="#1f1f1f" strokeWidth="1.3" strokeLinecap="round" />
      {pick(4, 15) === 0 && <path d="M12.5 22c1 9 14 9 15 0-2 3-13 3-15 0Z" fill="#1f1f1f" />}
    </svg>
  )
}
export function Avatar({ s, id, size = 28 }: { s: SpaceState | null; id: string; size?: number }): ReactNode {
  const h = s?.harnesses[id]
  if (h) return <Logo kind={h.config.kind} size={size} />
  return <Face id={id} avatar={isMine(id) ? store.me!.avatar : s?.members[id]?.avatar} size={size} />
}
/** A face with a dot that says whether its person is around. Nothing when they are not, or keep it for themselves. */
export function Around({ id, children }: { id: string; children: ReactNode }): ReactNode {
  const { state, label } = aroundOf(id)
  return <span className="around" title={state === 'offline' ? undefined : label}>{children}{state !== 'offline' && <i className={state} role="img" aria-label={label} />}</span>
}
export function TeamMark({ name, id, avatar, size = 30 }: { name: string; id: string; avatar?: string | null; size?: number }): ReactNode {
  const box = { width: size, height: size, borderRadius: size * 0.28 }
  if (avatar) return <img className="face" src={avatar} alt="" style={box} decoding="async" draggable={false} />
  let n = 0
  for (const c of id) n = (n * 31 + c.charCodeAt(0)) >>> 0
  const color = ['#c2410c', '#1c6fc4', '#2b7a3b', '#b3224f', '#6741d9', '#0b7285', '#8a6700'][n % 7]
  return <span className="mark" style={{ ...box, background: color, fontSize: size * 0.42 }}>{[...name.trim()].slice(0, 1).join('').toUpperCase()}</span>
}
export const AppMark = ({ size = 28 }: { size?: number }): ReactNode => (
  <svg className="appmark" viewBox="0 0 115 80" width={size} height={(size * 80) / 115} aria-hidden><path fill="var(--accent)" d="M30 72C15 72 6 63 6 51c0-11 8-19 19-20C28 17 40 8 55 8c16 0 28 10 31 24 13 0 23 8 23 20s-10 20-24 20Z" /><g fill="#fff"><circle cx="43" cy="42" r="4.500" /><circle cx="70" cy="42" r="4.500" /><path stroke="#fff" strokeWidth="2.500" strokeLinejoin="round" d="M49 50q7.500 10 15 0Z" /></g></svg>
)
export const GitHubMark = ({ size = 16 }: { size?: number }): ReactNode => <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden><path fill="currentColor" d="M8 0a8 8 0 0 0-2.500 15.600c.4.1.5-.2.5-.4v-1.500c-2.200.5-2.700-.9-2.700-.9-.4-.9-.9-1.200-.9-1.200-.7-.5.1-.5.1-.5.8.1 1.200.8 1.200.8.7 1.200 1.900.9 2.300.7.1-.5.3-.9.5-1.100-1.800-.2-3.600-.9-3.600-4 0-.9.3-1.600.8-2.100-.1-.2-.4-1 .1-2.100 0 0 .7-.2 2.200.8a7.700 7.700 0 0 1 4 0c1.500-1 2.200-.8 2.200-.8.4 1.100.2 1.900.1 2.100.5.6.8 1.300.8 2.100 0 3.100-1.900 3.700-3.700 3.900.3.300.6.800.6 1.500v2.200c0 .2.100.5.6.4A8 8 0 0 0 8 0Z" /></svg>

export const Dot = ({ state }: { state: HarnessLive['state'] | 'pending' | 'done' }): ReactNode => (
  <svg className={`dot ${state}`} viewBox="0 0 14 14" width="14" height="14" role="img" aria-label={state}>
    {state === 'offline' ? <circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeDasharray="1.6 1.9" />
      : state === 'done' ? <><circle cx="7" cy="7" r="6" fill="currentColor" /><path d="m4.4 7.2 1.8 1.8 3.4-3.7" fill="none" stroke="#fff" strokeWidth="1.4" /></>
        : state === 'waiting' || state === 'pending' ? <><circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M7 1.8a5.2 5.2 0 0 1 0 10.4Z" fill="currentColor" /></>
          : state === 'working' ? <><circle cx="7" cy="7" r="3.2" fill="currentColor" /><circle cx="7" cy="7" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeDasharray="1.6 1.9" /></>
            : <circle cx="7" cy="7" r="4" fill="currentColor" />}
  </svg>
)

/** `size` fixes the height too, so that a window with tabs or steps stays still while its content changes. `firm`: a click outside does not close it, because there is work in it. */
export function Dialog({ title, onClose, children, size = '', nav, foot, firm }: { firm?: boolean; title: ReactNode; onClose: () => void; children: ReactNode; size?: '' | 'free' | 'wide' | 'steps' | 'tabs' | 'view' | 'space'; nav?: ReactNode; foot?: ReactNode }): ReactNode {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    // The browser puts the focus on the first button it finds, and draws it as if somebody had chosen it. Only a box to write in deserves that.
    if (!document.activeElement?.matches('input, textarea')) d.focus()
  }, [])
  const outside = (): void => {
    // The click that closes an open list is only for the list.
    if (ref.current!.querySelector(':popover-open')) return
    if (firm) ref.current!.animate([{ scale: 1 }, { scale: 1.012 }, { scale: 1 }], 180); else onClose()
  }
  return (
    <dialog ref={ref} tabIndex={-1} className={size} aria-label={typeof title === 'string' ? title : undefined} onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose() }} onMouseDown={(e) => { if (e.target === ref.current) outside() }}>
      {nav && <nav className="tabnav">{nav}</nav>}
      <div className="sheet">
        <header><h2>{title}</h2><button className="icon" aria-label={t('Close')} title={t('Close')} onClick={onClose}><X size={17} /></button></header>
        <div className="body">{children}</div>
        {foot && <footer>{foot}</footer>}
      </div>
    </dialog>
  )
}
export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: readonly (readonly [T, string, ReactNode])[]; onChange: (v: T) => void }): ReactNode {
  return <div role="tablist" aria-orientation="vertical">{tabs.map(([k, label, icon]) => <button key={k} role="tab" aria-selected={k === value} onClick={() => onChange(k)}>{icon}<span>{t(label)}</span></button>)}</div>
}
export const Field = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }): ReactNode => (
  <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
)
export function Choice<T extends string>({ value, options, onChange, disabled, label, shut }: { value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean; label: string; /** Options that somebody else ruled out, and why. */ shut?: { list: T[]; why: string } }): ReactNode {
  return <div className="choice" role="radiogroup" aria-label={label}>{options.map(([v, l]) => <button type="button" role="radio" aria-checked={v === value} disabled={disabled || shut?.list.includes(v)} title={shut?.list.includes(v) ? shut.why : undefined} key={v} className={v === value ? 'on ' + v : shut?.list.includes(v) ? 'shut' : ''} onClick={() => onChange(v)}>{l}</button>)}</div>
}
export interface Option<T extends string = string> { value: T; label: string; icon?: ReactNode; hint?: string; /** Options in a row with the same group share a title. */ group?: string }
/** A list to pick from, drawn by us: the one of the system looks different on every computer. With `custom`, what is typed can be picked too. */
export function Select<T extends string>({ value, options, onChange, label, disabled, icon, custom, empty, className = '' }: { value: T; options: Option<T>[]; onChange: (v: T) => void; label: string; disabled?: boolean; icon?: ReactNode; custom?: (typed: string) => string; empty?: string; className?: string }): ReactNode {
  const id = useId().replace(/\W/g, ''), list = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false), [q, setQ] = useState(''), [at, setAt] = useState(0)
  const now = options.find((o) => o.value === value), long = options.length > 9 || !!custom, words = q.trim().toLowerCase()
  const shown = open ? options.filter((o) => !words || `${o.label} ${o.value} ${o.group ?? ''}`.toLowerCase().includes(words)) : []
  const extra = !!custom && !!words && !options.some((o) => o.value.toLowerCase() === words), size = shown.length + (extra ? 1 : 0)
  const pick = (i: number): void => { const v = i < shown.length ? shown[i]?.value : q.trim() as T; list.current?.hidePopover(); if (v !== undefined && v !== value) onChange(v) }
  useEffect(() => { if (open) box.current?.querySelector(`[data-n='${at}']`)?.scrollIntoView({ block: 'nearest' }) }, [open, at])
  const key = (e: KeyboardEvent): void => {
    const to = { ArrowDown: (at + 1) % (size || 1), ArrowUp: (at - 1 + size) % (size || 1), Home: 0, End: size - 1 }[e.key]
    if (to !== undefined && !(long && (e.key === 'Home' || e.key === 'End'))) { e.preventDefault(); setAt(to) } else if (e.key === 'Enter' || (e.key === ' ' && !long)) { e.preventDefault(); if (size) pick(at) }
    else if (!long && e.key.length === 1) { const i = shown.findIndex((o, k) => k > at && o.label.toLowerCase().startsWith(e.key.toLowerCase())), j = i < 0 ? shown.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase())) : i; if (j >= 0) setAt(j) }
  }
  return (
    <span className={`select ${className}`} style={{ '--anchor': `--s${id}` } as CSSProperties}>
      <button type="button" disabled={disabled} popoverTarget={id} aria-label={label} aria-haspopup="listbox" aria-expanded={open} title={now?.label ?? value} onKeyDown={(e) => { if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); list.current?.showPopover() } }}>{now?.icon ?? icon}<span>{now?.label ?? (value || empty)}</span><ChevronDown size={14} /></button>
      <div id={id} ref={list} popover="auto" className="list-box" tabIndex={-1} onKeyDown={key} onToggle={(e) => { const on = e.newState === 'open'; setOpen(on); if (on) { setQ(''); setAt(Math.max(0, options.findIndex((o) => o.value === value))); if (!long) list.current?.focus() } }}>
        {long && open && <label className="searchbox"><Search size={14} /><input autoFocus aria-label={t('Search')} placeholder={custom ? t('Search, or type your own') : t('Search')} value={q} onChange={(e) => { setQ(e.target.value); setAt(0) }} /></label>}
        <div ref={box} role="listbox" aria-label={label}>{shown.map((o, i) => <Fragment key={o.value}>{o.group && o.group !== shown[i - 1]?.group && <b className="group" role="presentation">{o.group}</b>}<button type="button" role="option" tabIndex={-1} data-n={i} aria-selected={o.value === value} className={i === at ? 'at' : ''} onMouseMove={() => { if (i !== at) setAt(i) }} onClick={() => pick(i)}>{o.icon}<span>{o.label}{o.hint && <small>{o.hint}</small>}</span>{o.value === value && <Check size={14} strokeWidth={3} />}</button></Fragment>)}
          {extra && <button type="button" role="option" tabIndex={-1} data-n={shown.length} aria-selected={false} className={at === shown.length ? 'at' : ''} onMouseMove={() => setAt(shown.length)} onClick={() => pick(shown.length)}><Plus size={14} /><span>{custom!(q.trim())}</span></button>}
          {open && !size && <p>{t('Nope, nothing')}</p>}</div></div></span>
  )
}
/** A number with its two buttons. */
export function Stepper({ value, min, max, onChange, label, disabled }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string; disabled?: boolean }): ReactNode {
  const fit = (n: number): number => Math.min(max, Math.max(min, Math.round(n) || min))
  return <span className="number-box"><button type="button" aria-label={t('One less')} disabled={disabled || value <= min} onClick={() => onChange(fit(value - 1))}><Minus size={14} /></button><input inputMode="numeric" aria-label={label} disabled={disabled} value={value} onChange={(e) => onChange(fit(Number(e.target.value.replace(/\D/g, ''))))} /><button type="button" aria-label={t('One more')} disabled={disabled || value >= max} onClick={() => onChange(fit(value + 1))}><Plus size={14} /></button></span>
}
/** A button that asks twice. The second press is where the first one was, so nobody has to chase it, and a double click does not count. */
export function Sure({ ask, yes, note, run, kind = 'danger' }: { ask: ReactNode; yes: string; note?: string; run: () => Promise<unknown>; kind?: string }): ReactNode {
  const [at, setAt] = useState(0)
  if (!at) return <button type="button" className={`button ${kind}`} onClick={() => setAt(Date.now())}>{ask}</button>
  return <span className="sure"><Button kind={kind + ' yes'} run={async () => { if (Date.now() - at > 450) await run() }}>{yes}</Button><button type="button" className="button quiet" onClick={() => setAt(0)}>{t('Never mind')}</button>{note && <span className="muted">{note}</span>}</span>
}
export const Switch = ({ on, onChange, label, hint, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }): ReactNode => (
  <label className="switch"><span>{label}{hint && <small>{hint}</small>}</span><input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /></label>
)
/** The switch alone, for a row that already says what it is about. */
export const Toggle = ({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }): ReactNode => (
  <span className="switch only"><input type="checkbox" role="switch" aria-label={label} checked={on} onChange={(e) => onChange(e.target.checked)} /></span>
)
export function CopyButton({ text, label = t('Copy') }: { text: string; label?: string }): ReactNode {
  const [done, setDone] = useState(false)
  return <button type="button" className="ghost" onClick={() => { void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }) }}>{done ? <Check size={14} /> : <Copy size={14} />}{done ? t('Copied') : label}</button>
}
/** Small button with a pending state, for actions that go through the relay. */
export function Button({ run, children, kind = '', disabled }: { run: () => Promise<unknown>; children: ReactNode; kind?: string; disabled?: boolean }): ReactNode {
  const [busy, setBusy] = useState(false)
  return <button type="button" className={`button ${kind}`} disabled={busy || disabled} onClick={() => { setBusy(true); void act(run()).finally(() => setBusy(false)) }}>{children}</button>
}
/** Code stays on its line and ends with an ellipsis. When something is hidden there is always a way to see all of it. */
export function CodeBox({ text, copy = true, children, limit = 12, open: whole, run }: { /** Runs it in the terminal. It is told whether all of it was in sight. */ run?: (seen: boolean) => Promise<unknown>; text: string; copy?: boolean; children?: ReactNode; limit?: number; /** Shown in full from the start. */ open?: boolean }): ReactNode {
  const ref = useRef<HTMLPreElement>(null)
  const [open, setOpen] = useState(!!whole), [cut, setCut] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current!
    const look = (): void => { if (!open) setCut(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) }
    look()
    const o = new ResizeObserver(look); o.observe(el)
    return () => o.disconnect()
  }, [text, open])
  return (
    <div className={`codebox ${open ? 'open' : ''}`}><pre ref={ref} tabIndex={open ? 0 : undefined} style={open ? undefined : { maxHeight: `${limit * 1.55 + 1.6}em` }}>{children ?? text}</pre>
      {(cut || open || copy) && <div className="codebar">{run && <button type="button" className="ghost run" title={t('Run it in the terminal at the side')} onClick={() => void act(run(open || !cut))}><Play size={13} />{t('Run')}</button>}{!whole && (cut || open) && <button type="button" className="ghost" onClick={() => setOpen(!open)}>{open ? <Minimize2 size={13} /> : <Maximize2 size={13} />}{open ? t('Fold it') : t('Show it all')}</button>}{copy && <CopyButton text={text} />}</div>}</div>
  )
}
/** Puts a list in another order: by dragging with a mouse or a finger, or with the arrows of the keyboard. The rows carry `data-row`. */
export function Grip({ at, size, onMove, label }: { at: number; size: number; onMove: (from: number, to: number) => void; label: string }): ReactNode {
  const [held, setHeld] = useState(false)
  const drag = (e: ReactPointerEvent<HTMLButtonElement>): void => {
    if (!held) return
    const rows = [...e.currentTarget.closest('[data-row]')!.parentElement!.children].filter((x) => x.hasAttribute('data-row'))
    const to = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return e.clientY >= b.top && e.clientY <= b.bottom })
    // It swaps once the pointer is past the middle, otherwise rows of different heights would jump back and forth.
    if (to < 0 || to === at) return
    const b = rows[to].getBoundingClientRect(), half = b.top + b.height / 2
    if (to > at ? e.clientY > half : e.clientY < half) onMove(at, to)
  }
  return <button type="button" className={`grab ${held ? 'held' : ''}`} aria-label={label} title={label} disabled={size < 2}
    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setHeld(true) }} onPointerMove={drag} onPointerUp={() => setHeld(false)} onPointerCancel={() => setHeld(false)}
    onKeyDown={(e) => { const to = e.key === 'ArrowUp' ? at - 1 : e.key === 'ArrowDown' ? at + 1 : -1; if (to >= 0 && to < size) { e.preventDefault(); onMove(at, to) } }}><GripVertical size={15} /></button>
}
/** The edge of a column, to make it wider or narrower: by dragging it, or with the arrows. A double click puts it back. While it moves only the style changes, so a long chat does not hold it up. */
export function Edge({ label, on, name, width, base, min, max, start, onSet, onPull }: { label: string; /** The element that carries the width, and the name of the property. */ on: string; name: string; width: number; base: number; min: number; max: () => number; /** The edge is where the column starts, not where it ends. */ start?: boolean; onSet: (w: number) => void; onPull?: (on: boolean) => void }): ReactNode {
  const held = useRef<{ x: number; w: number; now: number } | null>(null), fit = (w: number): number => Math.round(Math.max(min, Math.min(w, max())))
  const end = (e: ReactPointerEvent<HTMLDivElement>, keep: boolean): void => {
    const h = held.current; if (!h) return
    held.current = null; e.currentTarget.classList.remove('held'); onPull?.(false)
    if (!keep) e.currentTarget.closest<HTMLElement>(on)!.style.setProperty(name, `${h.w}px`); else if (h.now !== h.w) onSet(h.now)
  }
  return <div className={`grip ${start ? '' : 'end'}`} role="separator" aria-orientation="vertical" aria-label={label} title={label} aria-valuenow={width} aria-valuemin={min} aria-valuemax={max()} tabIndex={0}
    onPointerDown={(e) => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.classList.add('held'); held.current = { x: e.clientX, w: width, now: width }; onPull?.(true) }}
    onPointerMove={(e) => { const h = held.current; if (!h) return; h.now = fit(h.w + (e.clientX - h.x) * (start ? -1 : 1)); e.currentTarget.closest<HTMLElement>(on)!.style.setProperty(name, `${h.now}px`) }}
    onPointerUp={(e) => end(e, true)} onPointerCancel={(e) => end(e, false)} onDoubleClick={() => onSet(fit(base))}
    onKeyDown={(e) => { const by = e.key === 'ArrowLeft' ? -24 : e.key === 'ArrowRight' ? 24 : 0; if (by) { e.preventDefault(); onSet(fit(width + (start ? -by : by))) } }} />
}
/** A box that filters what is on the page. */
export const SearchBox = ({ value, onChange, label, size = 'slim', focus }: { value: string; onChange: (v: string) => void; label: string; size?: 'slim' | 'big' | ''; focus?: boolean }): ReactNode => (
  <label className={`searchbox ${size}`}><Search size={size === 'big' ? 16 : 14} /><input autoFocus={focus} placeholder={label} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange('') } }} />{value && <button type="button" className="icon small" aria-label={t('Clear')} title={t('Clear')} onClick={() => onChange('')}><X size={13} /></button>}</label>
)
/** True when every word that was typed is somewhere in these texts. */
export const matches = (q: string, ...texts: (string | null | undefined)[]): boolean => { const all = texts.join(' ').toLowerCase(); return q.trim().toLowerCase().split(/\s+/).every((w) => all.includes(w)) }

/** Picking several things of a page at once, to do the same to all of them. */
export interface Picks { on: boolean; ids: string[]; start: () => void; stop: () => void; flip: (id: string) => void; set: (ids: string[]) => void }
export function usePicks(): Picks {
  const [on, setOn] = useState(false), [ids, setIds] = useState<string[]>([])
  return { on, ids, start: () => setOn(true), stop: () => { setOn(false); setIds([]) }, flip: (id) => setIds((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id])), set: setIds }
}
export const PickButton = ({ p }: { p: Picks }): ReactNode => <button type="button" className="button" aria-pressed={p.on} onClick={() => (p.on ? p.stop() : p.start())}><ListChecks size={15} />{p.on ? t('Done') : t('Select')}</button>
/** Something that can be picked. While picking, a click anywhere on it only picks it. */
export function Pick({ p, id, name, may = true, children }: { p: Picks; id: string; name: string; may?: boolean; children: ReactNode }): ReactNode {
  const on = p.on && p.ids.includes(id)
  // The box around it is always there: with a new one everything inside would be drawn again, and blink.
  return <div className={p.on ? `pick ${on ? 'on' : ''} ${may ? '' : 'no'}` : 'unpicked'}><div inert={p.on}>{children}</div>{p.on && <button type="button" role="checkbox" aria-checked={on} aria-label={name} title={may ? name : t('You can\'t touch this one')} disabled={!may} onClick={() => p.flip(id)}><i>{on && <Check size={13} strokeWidth={3.5} />}</i></button>}</div>
}
/** What can be done with the picked ones. `all` are those on the page that this person may touch. */
export function PickBar({ p, all, remove, ask = t('Delete'), note, children }: { p: Picks; all: string[]; remove?: (ids: string[]) => Promise<unknown>; ask?: string; note?: string; children?: ReactNode }): ReactNode {
  const ids = p.ids.filter((x) => all.includes(x)), whole = ids.length === all.length
  if (!p.on) return null
  return <div className="pickbar" role="toolbar" aria-label={t('Selected')}><b>{plural(ids.length, '{n} selected', '{n} selected')}</b><button type="button" className="button quiet" disabled={!all.length} onClick={() => p.set(whole ? [] : all)}>{whole && all.length > 0 ? t('Select none') : t('Select all')}</button><span className="grow" />{note && ids.length > 0 && <small>{note}</small>}{ids.length > 0 && children}{remove && ids.length > 0 && <Sure key={ids.length} ask={<><Trash2 size={14} />{ask}</>} yes={plural(ids.length, 'Yes, {n}', 'Yes, all {n}')} run={() => remove(ids).then(p.stop)} />}<button type="button" className="icon" aria-label={t('Close')} title={t('Close')} onClick={p.stop}><X size={16} /></button></div>
}

/** Grey shapes in the place of what is on its way, so that nothing jumps when it arrives. */
export function Bones({ as = 'list', n = 6 }: { as?: 'list' | 'cards' | 'wall' | 'chat' | 'text' | 'page'; n?: number }): ReactNode {
  const wide = (i: number): CSSProperties => ({ width: `${[72, 54, 88, 63, 80, 47][i % 6]}%` })
  if (as === 'page') return <div className="page"><header className="top"><span className="bone" style={{ width: 120, height: 16 }} /></header><Bones as="wall" n={n} /></div>
  return <div className={`bones ${as}`} role="status" aria-label={t('Loading')}>{Array.from({ length: n }, (_, i) => as === 'text' ? <span key={i} className="bone" style={wide(i)} /> : <div key={i}><span className="bone dot-b" /><span><span className="bone" style={wide(i)} /><span className="bone thin" style={wide(i + 2)} /></span></div>)}</div>
}
export const moved = <T,>(list: T[], from: number, to: number): T[] => { const next = [...list]; next.splice(to, 0, ...next.splice(from, 1)); return next }
export const CopyLine = ({ text }: { text: string }): ReactNode => <div className="copyline"><code title={text}>{text}</code><CopyButton text={text} /></div>
export const Empty = ({ title, art, children, small }: { title: string; art?: ReactNode; children?: ReactNode; small?: boolean }): ReactNode => <div className={`empty ${small ? 'small' : ''}`}>{art}<h3>{title}</h3>{children}</div>
export const PicturePick = ({ children, onPick, className = 'button' }: { children: ReactNode; onPick: (a: string) => void; className?: string }): ReactNode => (
  <label className={className}>{children}<input type="file" accept="image/*" className="hide" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pickAvatar(f).then((a) => { if (a) onPick(a) }) }} /></label>
)
export async function pickAvatar(file: File): Promise<string | null> {
  try {
    const img = await createImageBitmap(file)
    const c = document.createElement('canvas'); c.width = c.height = 128
    const side = Math.min(img.width, img.height)
    c.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 128, 128)
    // A picture travels inside an event, which has a size limit.
    for (const q of [0.88, 0.7, 0.5]) { const u = c.toDataURL('image/jpeg', q); if (u.length < 23_000) return u }
    return null
  } catch { toast('Hmm, I can\'t open that picture. Try another one', true); return null }
}
export { call }
/** Invites open in the browser first. Whoever has the app can go on there: a page cannot see whether it is installed, so it asks. */
export function InApp({ link }: { link: string }): ReactNode {
  if (!WEB || /Android|iPhone|iPad|Mobile/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform))) return null
  return <div className="in-app"><span>{link.startsWith('airflow://join') ? t('You\'re invited! Do you have the app on this computer?') : t('Do you have the app on this computer?')}</span><a className="button" href={link}>{t('Open it in the app')}<ExternalLink size={14} /></a></div>
}
