// Looking at files without leaving the app: pictures, pages, documents, tables and code.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ChevronLeft, ChevronRight, Download, FolderOpen, X, ZoomIn, ZoomOut } from 'lucide-react'
import type { FileRef } from '../../../shared/events.ts'
import { t } from '../../../shared/i18n.ts'
import { act, bytes, call, setDock, show, store, useStep, WEB } from '../store.ts'
import { Code } from './code.tsx'
import { Bones, Button, Choice, Dialog } from './ui.tsx'

export type Sort = 'image' | 'page' | 'doc' | 'table' | 'code' | 'other'
const extOf = (name: string): string => name.match(/\.([A-Za-z0-9]{1,8})$/)?.[1].toLowerCase() ?? ''
const SORTS: Record<string, Sort> = Object.fromEntries((Object.entries({
  image: 'png jpg jpeg gif webp svg', page: 'html htm', doc: 'md markdown mdx', table: 'csv tsv',
  code: 'txt log json jsonc yaml yml toml xml ini diff patch js jsx ts tsx mjs cjs css scss py rb go rs java kt swift c h cpp hpp cs php sh sql vue svelte astro lua dart gradle'
}) as [Sort, string][]).flatMap(([sort, list]) => list.split(' ').map((x) => [x, sort])))
export const sortOf = (name: string): Sort => SORTS[extOf(name)] ?? 'other'

/** A sheet of paper with the kind of file on it. */
export const Sheet = ({ name, size = 40 }: { name: string; size?: number }): ReactNode => <span className={`sheet-icon is-${sortOf(name)}`} style={{ height: size, width: size * 0.8, fontSize: size * (extOf(name).length > 3 ? 0.2 : 0.24) }} aria-hidden><b>{(extOf(name) || '?').slice(0, 4)}</b></span>

const urls = new Map<string, string>()
export const mimeFor = (f: FileRef): string => (extOf(f.name) === 'svg' ? 'image/svg+xml' : f.mime)
const bytesOf = (f: FileRef): Promise<Uint8Array<ArrayBuffer>> => call('file', f)
/** The address of a picture, once it is here. Pictures that you just picked are here already. */
export function usePicture(f: FileRef): { src: string | undefined; failed: boolean } {
  const wanted = sortOf(f.name) === 'image'
  const [src, setSrc] = useState(urls.get(f.blob)), [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!wanted || src) return
    let live = true
    bytesOf(f).then((d) => { const u = URL.createObjectURL(new Blob([d], { type: mimeFor(f) })); urls.set(f.blob, u); if (live) setSrc(u) }).catch(() => { if (live && store.status === 'online') setFailed(true) })
    return () => { live = false }
  }, [f.blob, wanted, src, store.status])
  return { src, failed }
}
export const keepPicture = (f: FileRef, url: string): void => { urls.set(f.blob, url) }

export type Viewing = { name: string; ref: FileRef } | { name: string; agent: string; path: string }
/** Pages, documents and code open at the side, so that the chat stays in sight. */
const beside = (v: Viewing): void => { store.look = { v }; setDock('preview') }
export const viewFile = (ref: FileRef): void => { if (sortOf(ref.name) === 'other') void act(call('saveFile', ref)); else if (sortOf(ref.name) === 'image') show({ viewer: { name: ref.name, ref } }); else beside({ name: ref.name, ref }) }
export const viewLocal = (agent: string, path: string): void => beside({ name: path.split('/').at(-1)!, agent, path })

/** Splits a table made of text. Quotes may hold commas and new lines. */
export function cells(text: string, by: string): string[][] {
  const out: string[][] = [[]]
  let cell = '', quoted = false
  const end = (): void => { out.at(-1)!.push(cell); cell = '' }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++ } else quoted = false } else if (c === '"') quoted = true
    else if (c === by) end()
    else if (c === '\n') { end(); out.push([]) } else if (c !== '\r') cell += c
  }
  end()
  return out.filter((r) => r.length > 1 || r[0]).slice(0, 500)
}
function Page({ html }: { html: string }): ReactNode {
  const [src, setSrc] = useState(''), frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => { void act(call<string>('page', html)).then((u) => { if (u) setSrc(u) }) }, [html])
  return src ? <iframe ref={frame} className="page-frame" onLoad={WEB ? () => frame.current?.contentWindow?.postMessage(html, '*') : undefined} src={src} sandbox="allow-scripts" title={t('Preview')} referrerPolicy="no-referrer" /> : <span className="loading center" />
}
/** The size that the page asks for, and the link around the picture, are kept. */
const imageOf = (x: Element): Node => {
  const size = (n: string): string | undefined => x.getAttribute(n)?.match(/^(\d{1,4})(px)?$/)?.[1], to = x.closest('a[href]')?.getAttribute('href')
  const image: Node = { type: 'image', url: x.getAttribute('src')!, alt: x.getAttribute('alt') ?? '', data: { hProperties: { width: size('width'), height: size('height') } } }
  return to ? { type: 'link', url: to, children: [image] } : image
}
/** HTML inside a document is read for its words and its pictures. A page that nobody sees takes the tags off, and runs nothing. */
const wordsOnly = () => (tree: Node): void => {
  const walk = (n: Node): void => { n.children = n.children?.flatMap((c) => { if (c.type !== 'html') { walk(c); return [c] } const body = new DOMParser().parseFromString(c.value ?? '', 'text/html').body, value = body.textContent, pics = [...body.querySelectorAll('img[src]')].slice(0, 60).map(imageOf); if (!value.trim() && !pics.length) return []; const inside = [...pics, ...(value.trim() ? [{ type: 'text', value }] : [])]; return n.type === 'root' ? [{ type: 'paragraph', children: inside }] : inside }) }
  walk(tree)
}
interface Node { type: string; value?: string; children?: Node[]; url?: string; alt?: string; data?: object }
/** A document, on paper. */
export const Doc = ({ text, small, onLink, picture }: { text: string; small?: boolean; /** Takes over the links it knows. */ onLink?: (href: string) => boolean; /** Draws the pictures. Without it there are only their names. */ picture?: (src: string, alt: string, size: CSSProperties) => ReactNode }): ReactNode => <article className={`md ${small ? 'note-doc' : 'paper-doc'}`}><Markdown remarkPlugins={[remarkGfm, wordsOnly]} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer" onClick={(e) => { if (href && onLink?.(href)) e.preventDefault() }}>{children}</a>, img: ({ src, alt, width, height }) => (picture && typeof src === 'string' ? picture(src, alt ?? '', { width: Number(width) || undefined, maxHeight: Number(height) || undefined }) : <em>{alt}</em>), pre: ({ children }) => <pre className="plain-pre">{children}</pre> }}>{text.replace(/^---\n[\s\S]*?\n---\n/, '')}</Markdown></article>
const reading = (v: Viewing): Promise<string> => ('ref' in v ? bytesOf(v.ref).then((d) => new TextDecoder().decode(d)) : call<string>('peek', v.agent, v.path))
/** What is in a file, shown the way it wants to be shown. */
export function Look({ v, side }: { v: Viewing; side?: boolean }): ReactNode {
  const sort = sortOf(v.name), picture = 'ref' in v && sort === 'image' ? v.ref : null, both = sort === 'page' || sort === 'doc' || sort === 'table'
  const [text, setText] = useState<string | null>(null), [problem, setProblem] = useState(''), [source, setSource] = useState(false)
  useEffect(() => { if (!picture) reading(v).then(setText, (e: Error) => setProblem(e.message)) }, [])
  return (
    <>{both && <div className="look-bar"><Choice label={t('Show')} value={source ? 'source' : 'nice'} options={[['nice', t('Preview')], ['source', t('Source')]]} onChange={(x) => setSource(x === 'source')} /></div>}
      {problem ? <p className="alert">{t(problem)}</p> : picture ? <Picture f={picture} /> : text === null ? <Bones as="text" n={12} />
        : source || !both ? <Code text={text} path={v.name} />
          : sort === 'page' ? <Page html={text} />
            : sort === 'doc' ? <Doc text={text} small={side} />
              : <div className="table-wrap"><table>{cells(text, extOf(v.name) === 'tsv' ? '\t' : text.split('\n')[0].includes(';') && !text.split('\n')[0].includes(',') ? ';' : ',').map((r, i) => <tr key={i}>{r.map((c, k) => (i ? <td key={k}>{c}</td> : <th key={k}>{c}</th>))}</tr>)}</table></div>}</>
  )
}
export const LookTools = ({ v }: { v: Viewing }): ReactNode => <><span className="muted cut-line" title={'ref' in v ? undefined : v.path}>{'ref' in v ? bytes(v.ref.size) : v.path}</span><span className="grow" />
  {'ref' in v ? <Button run={() => call('saveFile', v.ref)}><Download size={14} />{t('Save')}</Button> : !WEB && <Button run={() => call('reveal', v.agent, v.path)}><FolderOpen size={14} />{t('Show in folder')}</Button>}</>
export const Viewer = ({ v, onClose }: { v: Viewing; onClose: () => void }): ReactNode => 'ref' in v && sortOf(v.name) === 'image' ? <Lightbox first={v.ref} onClose={onClose} /> : <Dialog title={v.name} size="view" onClose={onClose} foot={<LookTools v={v} />}><Look v={v} /></Dialog>
/** The pictures of the chat that this one was sent in, in order. */
function around(f: FileRef): FileRef[] {
  for (const s of store.spaces.values()) {
    const m = s.messages.find((x) => !x.deleted && x.files.some((y) => y.blob === f.blob)); if (!m) continue
    return [...new Map(s.messages.filter((x) => x.channel === m.channel && x.side === m.side && !x.deleted).flatMap((x) => x.files).filter((x) => sortOf(x.name) === 'image').map((x) => [x.blob, x])).values()]
  }
  return [f]
}
const CLOSEST = 8
/** A picture on the whole screen. Wheel, two fingers, a click or the buttons bring it closer; held, it moves around; the others of the chat are on its sides. */
function Lightbox({ first, onClose }: { first: FileRef; onClose: () => void }): ReactNode {
  const box = useRef<HTMLDialogElement>(null), stage = useRef<HTMLDivElement>(null), pic = useRef<HTMLImageElement>(null)
  const [all] = useState(() => around(first)), [i, setI] = useState(() => Math.max(0, all.findIndex((x) => x.blob === first.blob))), [zoom, setZoom] = useState(1)
  const f = all[i] ?? first, { src, failed } = usePicture(f), at = useRef({ k: 1, x: 0, y: 0 })
  // The next one is fetched while this one is being looked at.
  usePicture(all[i + 1] ?? f)
  useStep(true, onClose)
  const put = (k: number, x: number, y: number): void => {
    const img = pic.current, s = stage.current; if (!img || !s) return
    const room = (whole: number, seen: number): number => Math.max(0, (whole * k - seen) / 2), wx = room(img.offsetWidth, s.clientWidth), wy = room(img.offsetHeight, s.clientHeight)
    at.current = { k, x: Math.max(-wx, Math.min(wx, x)), y: Math.max(-wy, Math.min(wy, y)) }
    img.style.transform = `translate(${at.current.x}px, ${at.current.y}px) scale(${k})`; setZoom(k)
  }
  /** Closer or further, while the point under the pointer stays where it is. */
  const to = (want: number, px?: number, py?: number): void => {
    const b = stage.current!.getBoundingClientRect(), k = Math.max(1, Math.min(CLOSEST, want)), was = at.current, x = px === undefined ? 0 : px - b.left - b.width / 2, y = py === undefined ? 0 : py - b.top - b.height / 2
    put(k, x - ((x - was.x) * k) / was.k, y - ((y - was.y) * k) / was.k)
  }
  const step = (by: number): void => { if (all[i + by]) { at.current = { k: 1, x: 0, y: 0 }; setZoom(1); setI(i + by) } }
  useEffect(() => { const d = box.current!; if (!d.open) d.showModal(); d.focus() }, [])
  useEffect(() => {
    const s = stage.current!, wheel = (e: WheelEvent): void => { e.preventDefault(); to(at.current.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0035)), e.clientX, e.clientY) }, fit = (): void => put(at.current.k, at.current.x, at.current.y)
    s.addEventListener('wheel', wheel, { passive: false }); window.addEventListener('resize', fit)
    return () => { s.removeEventListener('wheel', wheel); window.removeEventListener('resize', fit) }
  }, [])
  const hands = useRef(new Map<number, { x: number; y: number }>()), press = useRef({ x: 0, y: 0, moved: false, many: false })
  const down = (e: ReactPointerEvent): void => {
    if (e.button) return
    e.currentTarget.setPointerCapture(e.pointerId); hands.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (hands.current.size === 1) press.current = { x: e.clientX, y: e.clientY, moved: false, many: false }; else press.current.many = true
  }
  const move = (e: ReactPointerEvent): void => {
    const h = hands.current, was = h.get(e.pointerId); if (!was) return
    const now = { x: e.clientX, y: e.clientY }, p = press.current
    if (Math.hypot(now.x - p.x, now.y - p.y) > 6) p.moved = true
    const other = [...h].find(([id]) => id !== e.pointerId)?.[1]; h.set(e.pointerId, now)
    if (other) {
      const gap = (a: { x: number; y: number }): number => Math.max(1, Math.hypot(a.x - other.x, a.y - other.y)), v = at.current
      put(v.k, v.x + (now.x - was.x) / 2, v.y + (now.y - was.y) / 2); to((v.k * gap(now)) / gap(was), (now.x + other.x) / 2, (now.y + other.y) / 2)
    } else if (at.current.k > 1) put(at.current.k, at.current.x + now.x - was.x, at.current.y + now.y - was.y)
  }
  const up = (e: ReactPointerEvent): void => {
    if (!hands.current.delete(e.pointerId) || hands.current.size || e.type === 'pointercancel') return
    const p = press.current, dx = e.clientX - p.x, dy = e.clientY - p.y; if (p.many) return
    if (p.moved) { if (at.current.k === 1 && e.pointerType !== 'mouse') { if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1); else if (dy > 90) onClose() } return }
    const b = pic.current?.getBoundingClientRect()
    // The picture holds the pointer, so where it was pressed says what was pressed.
    if (!b || e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) onClose(); else if (at.current.k > 1) put(1, 0, 0); else to(2.5, e.clientX, e.clientY)
  }
  const key = (e: ReactKeyboardEvent): void => { const run = ({ ArrowLeft: () => step(-1), ArrowRight: () => step(1), '+': () => to(at.current.k * 1.5), '=': () => to(at.current.k * 1.5), '-': () => to(at.current.k / 1.5), 0: () => put(1, 0, 0) } as Record<string, () => void>)[e.key]; if (run && !e.metaKey && !e.ctrlKey) { e.preventDefault(); run() } }
  return (
    <dialog ref={box} tabIndex={-1} className="lightbox" aria-label={f.name} onKeyDown={key} onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose() }}>
      <header><b className="cut-line" title={f.name}>{f.name}</b><small>{all.length > 1 && `${i + 1} / ${all.length} · `}{bytes(f.size)}</small><span className="grow" />
        <button className="icon not-phone" disabled={zoom <= 1} title={t('Further')} aria-label={t('Further')} onClick={() => to(at.current.k / 1.5)}><ZoomOut size={18} /></button><button className="percent not-phone" title={t('Whole picture')} onClick={() => put(1, 0, 0)}>{Math.round(zoom * 100)}%</button><button className="icon not-phone" disabled={zoom >= CLOSEST} title={t('Closer')} aria-label={t('Closer')} onClick={() => to(at.current.k * 1.5)}><ZoomIn size={18} /></button>
        <button className="icon" title={t('Save')} aria-label={t('Save')} onClick={() => void act(call('saveFile', f))}><Download size={18} /></button><button className="icon" title={t('Close')} aria-label={t('Close')} onClick={onClose}><X size={19} /></button></header>
      <div ref={stage} className={`photo ${zoom > 1 ? 'near' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>{failed ? <p className="alert">{t('This one is gone')}</p> : src ? <img key={f.blob} ref={pic} src={src} alt={f.name} draggable={false} /> : <span className="loading" />}</div>
      {i > 0 && <button className="icon turn" title={t('Previous picture')} aria-label={t('Previous picture')} onClick={() => step(-1)}><ChevronLeft size={24} /></button>}{i < all.length - 1 && <button className="icon turn next" title={t('Next picture')} aria-label={t('Next picture')} onClick={() => step(1)}><ChevronRight size={24} /></button>}
    </dialog>
  )
}
function Picture({ f }: { f: FileRef }): ReactNode {
  const { src, failed } = usePicture(f)
  return failed ? <p className="alert">{t('This one is gone')}</p> : src ? <img className="full" src={src} alt={f.name} /> : <span className="loading center" />
}

/** A file in a message: pictures as they are, everything else as a card that opens. */
export function Attachment({ f }: { f: FileRef }): ReactNode {
  const { src, failed } = usePicture(f), sort = sortOf(f.name)
  if (sort === 'image' && !failed) return <button className="shot" onClick={() => viewFile(f)} aria-label={t('Open {name}', { name: f.name })}>{src ? <img src={src} alt={f.name} loading="lazy" decoding="async" /> : <span className="loading" />}</button>
  return <button className="file" onClick={() => viewFile(f)} title={f.name}><Sheet name={f.name} /><span><b>{f.name}</b><small>{failed ? t('This one is gone') : `${sort === 'other' ? t('Save') : t('Open')} · ${bytes(f.size)}`}</small></span></button>
}
