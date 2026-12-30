// The box where people write: files with a preview, mentions, shortcuts, polls and GIFs.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, AtSign, Bookmark, ChartBarBig, Clapperboard, CornerUpLeft, Paperclip, Plus, RotateCw, Sparkles, X } from 'lucide-react'
import type { FileRef } from '../../../shared/events.ts'
import type { Gif } from '../../../main/giphy.ts'
import { crewOf, has, inChannel, instructors, mayIn, mayInstruct, type Message, type SpaceState } from '../../../shared/reducer.ts'
import { ALL, EVERY, findMentions, mentionables } from '../../../shared/mentions.ts'
import { t } from '../../../shared/i18n.ts'
import { gist } from '../../../shared/gif.ts'
import { act, agentsOf, bytes, call, channelTitle, draftOf, isMine, liveOf, moodOf, nameIn, naps, publish, setDraft, show, spaceName, toast, useStore } from '../store.ts'
import { Avatar, Button, Dialog, Dot, Empty, Field } from './ui.tsx'
import { Scene } from './art.tsx'
import { WakeButton } from './harness.tsx'
import { fromWho } from './people.tsx'
import { keepPicture, Sheet, sortOf } from './viewer.tsx'

/** Ready-made requests. People can add their own, which stay on this computer. */
const READY: [string, string][] = [
  ['recap', 'tell me what changed since yesterday and what comes next'], ['explain', 'explain this to me like I just joined: '], ['review', 'review the open changes and tell me what you would fix before merging'],
  ['tests', 'run the tests and fix what is broken'], ['bug', 'look into this bug, and tell me the cause before you change anything: '], ['plan', 'split this into small steps and put them on the board: ']
]
interface Shortcut { name: string; text: string }
const saved = (): Shortcut[] => { try { return JSON.parse(localStorage.getItem('shortcuts') ?? '[]') as Shortcut[] } catch { return [] } }

interface Pick { key: number; name: string; size: number; url: string | null; data: File; ref: FileRef | null; failed: boolean }
let keys = 0
const isPicture = (name: string): boolean => sortOf(name) === 'image'
function Tray({ picks, onRemove, onRetry }: { picks: Pick[]; onRemove: (p: Pick) => void; onRetry: (p: Pick) => void }): ReactNode {
  return (
    <ul className="tray" aria-label={t('Attachments')}>{picks.map((p) => (
      <li key={p.key} className={`${p.url ? 'pic' : ''} ${p.failed ? 'failed' : p.ref ? '' : 'going'}`} title={p.name}>
        {p.url ? <img src={p.url} alt={p.name} /> : <><Sheet name={p.name} size={44} /><span><b>{p.name}</b><small>{p.failed ? t('Did not make it') : bytes(p.size)}</small></span></>}
        {p.failed ? <button className="again" aria-label={t('Try {name} again', { name: p.name })} title={t('Try again')} onClick={() => onRetry(p)}><RotateCw size={16} /></button> : !p.ref && <span className="loading" />}
        <button className="away" aria-label={t('Remove {name}', { name: p.name })} title={t('Remove')} onClick={() => onRemove(p)}><X size={13} strokeWidth={2.500} /></button>
      </li>))}</ul>
  )
}

/** A press anywhere else closes what is open. Not a click: a phone tells nobody about a tap on something that is no button. */
function useOutside(on: boolean, inside: string, close: () => void): void {
  const latest = useRef(close); latest.current = close
  useEffect(() => {
    if (!on) return
    const out = (e: PointerEvent): void => { if (!(e.target as Element).closest(inside)) latest.current() }
    document.addEventListener('pointerdown', out)
    return () => document.removeEventListener('pointerdown', out)
  }, [on, inside])
}
type Menu = { kind: '@' | '/'; query: string; at: number; pick: number }
export function Composer({ s, channel, reply, setReply, onEditLast }: { s: SpaceState; channel: string; reply: Message | null; setReply: (m: Message | null) => void; onEditLast: () => void }): ReactNode {
  const { me } = useStore()
  const [text, setText] = useState(draftOf(channel)), [picks, setPicks] = useState<Pick[]>([]), [sending, setSending] = useState(false)
  const [menu, setMenu] = useState<Menu | null>(null), [open, setOpen] = useState<'' | 'poll' | 'gif' | 'shortcut'>('')
  const box = useRef<HTMLTextAreaElement>(null), chooser = useRef<HTMLInputElement>(null), typed = useRef(0)
  useEffect(() => { box.current?.focus() }, [channel, reply])
  useEffect(() => {
    const take = (e: Event): void => { if ((e as CustomEvent).detail === channel) { setText(draftOf(channel)); box.current?.focus() } }
    window.addEventListener('draft', take)
    return () => window.removeEventListener('draft', take)
  }, [channel])
  useLayoutEffect(() => { const b = box.current!; if (!b.offsetParent) return; b.style.height = '0'; b.style.height = Math.min(b.scrollHeight, 220) + 'px' }, [text])
  const crew = agentsOf(s).filter((h) => inChannel(s, h, channel)), files = has(s, 'files') && mayIn(s, me!.id, channel, 'files')

  const people = menu?.kind === '@' ? mentionables(s).filter((p) => !isMine(p.id) && p.name.toLowerCase().includes(menu.query.toLowerCase()) && (!p.harness || inChannel(s, s.harnesses[p.id], channel))).slice(0, 8) : []
  if (menu?.kind === '@' && crew.length > 1 && ALL.some((x) => x.startsWith(menu.query.toLowerCase()))) people.unshift({ id: EVERY, name: t('everyone'), harness: true })
  const shortcuts = menu?.kind === '/' ? [...saved(), ...READY.map(([name, x]) => ({ name: t(name), text: t(x) }))].filter((x) => x.name.toLowerCase().startsWith(menu.query.toLowerCase())).slice(0, 9) : []
  const size = menu?.kind === '/' ? shortcuts.length + 1 : people.length

  const write = (v: string): void => { setText(v); setDraft(channel, v) }
  const change = (v: string): void => {
    write(v)
    const at = box.current!.selectionStart, m = v.slice(0, at).match(/(^|\s)@([\p{L}\p{N}._ -]{0,24})$/u), slash = v.slice(0, at).match(/^\/([\p{L}\p{N}_-]{0,24})$/u)
    setMenu(m ? { kind: '@', query: m[2], at: at - m[2].length, pick: 0 } : slash ? { kind: '/', query: slash[1], at: 1, pick: 0 } : null)
    if (v && Date.now() - typed.current > 3000) { typed.current = Date.now(); void call('typing', s.id, channel).catch(() => {}) }
  }
  const caret = (at: number): void => { requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(at, at) }) }
  const choose = (i: number): void => {
    const m = menu!
    setMenu(null)
    if (m.kind === '/') {
      const x = shortcuts[i]
      if (!x) { setOpen('shortcut'); return }
      // A request needs somebody to do it.
      const h = crew.find((y) => mayInstruct(s, y, me!.id, channel)), next = h && !findMentions(s, x.text).length ? `@${h.config.name} ${x.text}` : x.text
      write(next); caret(next.length)
    } else { const name = people[i].name, next = text.slice(0, m.at) + name + ' ' + text.slice(m.at + m.query.length); write(next); caret(m.at + name.length + 1) }
  }
  // A slash alone was there only to open the list.
  const shut = (): void => { setMenu(null); if (text === '/') write('') }
  useOutside(!!menu, '.composer > .menu, .composer > textarea, .menu-key', shut)
  const upload = (p: Pick): void => {
    const set = (patch: Partial<Pick>): void => setPicks((all) => all.map((x) => (x.key === p.key ? { ...x, ...patch } : x)))
    set({ failed: false })
    void act(p.data.arrayBuffer().then((d) => call<FileRef>('upload', s.id, p.name, d))).then((ref) => { if (ref && p.url) keepPicture(ref, p.url); set(ref ? { ref } : { failed: true }) })
  }
  const add = (list: File[]): void => {
    if (!files) { toast('Files are off in this channel', true); return }
    const fresh = list.slice(0, 10 - picks.length).map((f): Pick => { const name = f.name || 'image.png'; return { key: ++keys, name, size: f.size, url: isPicture(name) ? URL.createObjectURL(f) : null, data: f, ref: null, failed: false } })
    setPicks((x) => [...x, ...fresh]); fresh.forEach(upload); box.current?.focus()
  }
  // Files are let go anywhere on the chat, and end up here.
  const take = useRef(add); take.current = add
  useEffect(() => { const got = (e: Event): void => { const d = (e as CustomEvent<{ channel: string; files: File[] }>).detail; if (d.channel === channel) take.current(d.files) }; window.addEventListener('dropped', got); return () => window.removeEventListener('dropped', got) }, [channel])
  const remove = (p: Pick): void => { setPicks((x) => x.filter((y) => y.key !== p.key)); if (p.url && !p.ref) URL.revokeObjectURL(p.url) }
  const waiting = picks.some((p) => !p.ref), ready = !sending && !waiting && (!!text.trim() || picks.length > 0)
  const post = async (body: string, files: FileRef[]): Promise<boolean> => {
    setSending(true)
    const id = await publish(s.id, { type: 'message.send', channel, text: body, replyTo: reply?.id ?? null, mentions: findMentions(s, body, channel), files })
    setSending(false)
    if (id) setReply(null)
    requestAnimationFrame(() => box.current?.focus())
    return !!id
  }
  const send = async (): Promise<void> => { if (ready && await post(text.trim(), picks.map((p) => p.ref!))) { write(''); setPicks([]) } }

  const mentioned = findMentions(s, text, channel).filter((id) => s.harnesses[id]).map((id) => s.harnesses[id])
  // One that jumps in without being called reads only the people it listens to. Whoever writes to it has to know, or waits for nothing.
  const jumps = mentioned.length || !text.trim() ? [] : agentsOf(s).filter((h) => h.config.listen === 'all' && inChannel(s, h, channel))
  const deaf = mentioned.find((h) => !mayInstruct(s, h, me!.id, channel)) ?? (jumps.every((h) => !mayInstruct(s, h, me!.id, channel)) ? jumps[0] : undefined), away = mentioned.find((h) => ['offline', 'idle'].includes(moodOf(h.id).state))
  const listens = deaf && (mayInstruct(s, deaf, me!.id) ? fromWho().find((x) => x[0] === s.channels[channel].rules.agents)![1].toLowerCase() : undefined) || deaf && { owner: nameIn(s, deaf.owner), admins: t('admins'), moderators: t('moderators'), members: t('members') }[instructors(deaf)]
  const crowd = mentioned.length > 1 && crewOf(s, { author: me!.id, channel, mentions: mentioned.map((h) => h.id) }).filter((x) => ['listening', 'working', 'waiting'].includes(moodOf(x).state)).length > 1
  const taken = mentioned.length === 1 && liveOf(mentioned[0].id)?.state === 'working' ? mentioned[0] : undefined
  const note = deaf ? t('{name} only listens to {who}, so it won\'t act on this.', { name: deaf.config.name, who: listens! }) : !away ? taken ? t('{name} is on something. It reads this along the way.', { name: taken.config.name }) : crowd ? t('They sort it out backstage and send you one answer.') : null
    : moodOf(away.id).state === 'idle' ? t('{name} is open but not listening. If it doesn\'t answer, wake it up again.', { name: away.config.name })
      : naps(away.id) ? t('{name} is napping. Send this: it wakes up on its own.', { name: away.config.name })
      : isMine(away.owner) ? t('{name} is asleep. Send this anyway, it reads it as soon as it wakes up.', { name: away.config.name }) : t('{name} is asleep. It\'ll read this when {who} opens it.', { name: away.config.name, who: nameIn(s, away.owner) })
  return (
    <div className="composer">
      {menu && size > 0 && <div className={`menu ${menu.kind === '/' ? 'wide' : ''}`} role="listbox">
        {people.map((o, i) => <button key={o.id} role="option" aria-selected={i === menu.pick} className={i === menu.pick ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); choose(i) }}>{o.id === EVERY ? <Sparkles size={18} /> : <Avatar s={s} id={o.id} size={22} />}<span>{o.name}{o.id === EVERY && <small>{t('Every agent in here')}</small>}</span>{o.harness && o.id !== EVERY && <Dot state={liveOf(o.id)?.state ?? 'offline'} />}</button>)}
        {menu.kind === '/' && <>{shortcuts.map((x, i) => <button key={x.name + i} role="option" aria-selected={i === menu.pick} className={i === menu.pick ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); choose(i) }}><b>/{x.name}</b><span>{x.text}</span></button>)}
          <button role="option" aria-selected={menu.pick === shortcuts.length} className={`plus ${menu.pick === shortcuts.length ? 'on' : ''}`} onMouseDown={(e) => { e.preventDefault(); choose(shortcuts.length) }}><Plus size={15} /><span>{t('Make your own shortcut')}</span></button></>}</div>}
      {open === 'gif' && <GifPicker onClose={() => { setOpen(''); box.current?.focus() }} onPick={(g) => { setOpen(''); void post(g.url, []) }} />}
      {reply && <div className="replying"><CornerUpLeft size={14} /><span>{t('Replying to')} <b>{nameIn(s, reply.author)}</b> {gist(reply.text)}</span><button className="icon" aria-label={t('Cancel reply')} onClick={() => setReply(null)}><X size={14} /></button></div>}
      {note && <div className="note"><span>{note}</span>{!deaf && away && isMine(away.owner) && !naps(away.id) && <WakeButton id={away.id} kind={away.config.kind} small />}</div>}
      {picks.length > 0 && <Tray picks={picks} onRemove={remove} onRetry={upload} />}
      <textarea ref={box} rows={1} value={text} aria-label={t('Message')} placeholder={s.kind === 'dm' ? t('Text {name}', { name: spaceName(s) }) : t('Say something in #{name}', { name: channelTitle(s, channel) })} onChange={(e) => change(e.target.value)}
        onPaste={(e) => { const l = [...e.clipboardData.files]; if (l.length) { e.preventDefault(); add(l) } }}
        onKeyDown={(e) => {
          if (menu && size) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setMenu({ ...menu, pick: (menu.pick + (e.key === 'ArrowDown' ? 1 : size - 1)) % size }); return }
            if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(menu.pick); return }
            if (e.key === 'Escape') { setMenu(null); return }
          }
          if (e.key === 'Escape') setReply(null)
          if (e.key === 'ArrowUp' && !text && !picks.length) { e.preventDefault(); onEditLast() }
          // On the keyboard of a phone Enter goes to a new line, the arrow sends.
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); void send() }
        }} />
      <div className="bar">
        <input ref={chooser} type="file" multiple hidden onChange={(e) => { add([...e.target.files!]); e.target.value = '' }} />
        {files && <button className="icon" title={t('Drop a file')} aria-label={t('Attach files')} onClick={() => chooser.current!.click()}><Paperclip size={17} /></button>}
        {agentsOf(s).length > 0 && <button className="icon menu-key" title={t('Call an agent')} aria-label={t('Call an agent')} onClick={() => { if (menu?.kind === '@') { shut(); return } const v = text && !/\s$/.test(text) ? `${text} @` : `${text}@`; write(v); setMenu({ kind: '@', query: '', at: v.length, pick: 0 }); caret(v.length) }}><AtSign size={17} /></button>}
        <button className="icon menu-key" title={t('Shortcuts')} aria-label={t('Shortcuts')} onClick={() => { if (menu?.kind === '/') { shut(); return } if (text) { setOpen('shortcut'); return } write('/'); setMenu({ kind: '/', query: '', at: 1, pick: 0 }); caret(1) }}><Bookmark size={17} /></button>
        <button className="icon gif-key" title={t('Send a GIF')} aria-label={t('Send a GIF')} aria-expanded={open === 'gif'} onClick={() => setOpen(open === 'gif' ? '' : 'gif')}><Clapperboard size={17} /></button>
        {has(s, 'polls') && mayIn(s, me!.id, channel, 'polls') && <button className="icon" title={t('Start a poll')} aria-label={t('Start a poll')} onClick={() => setOpen('poll')}><ChartBarBig size={18} /></button>}
        <span className="grow" />{sending && <span className="loading" />}
        <button className="send" aria-label={t('Send')} disabled={!ready} onClick={() => void send()}><ArrowUp size={17} strokeWidth={2.500} /></button>
      </div>
      {open === 'poll' && <NewPoll s={s} channel={channel} onClose={() => setOpen('')} />}
      {open === 'shortcut' && <Shortcuts first={text.startsWith('/') ? '' : text} onClose={() => { setOpen(''); if (text === '/') write('') }} />}
    </div>
  )
}

function Shortcuts({ first, onClose }: { first: string; onClose: () => void }): ReactNode {
  const [list, setList] = useState(saved), [name, setName] = useState(''), [text, setText] = useState(first)
  const keep = (l: Shortcut[]): void => { setList(l); localStorage.setItem('shortcuts', JSON.stringify(l)) }
  return (
    <Dialog title={t('Your shortcuts')} onClose={onClose} foot={<><span className="grow" /><button className="button primary" disabled={!name.trim() || !text.trim()} onClick={() => { keep([...list.filter((x) => x.name !== name), { name, text: text.trim() }]); onClose() }}>{t('Save')}</button></>}>
      <p className="muted">{t('Things you ask all the time, one slash away. Type / in an empty message to use them.')}</p>
      <Field label={t('Name')}><input autoFocus value={name} maxLength={24} placeholder={t('deploy')} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-'))} /></Field>
      <Field label={t('What should it write?')}><textarea rows={4} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} /></Field>
      {list.length > 0 && <div className="people">{list.map((x) => <div key={x.name}><span>/{x.name}<small className="cut-line">{x.text}</small></span><button className="icon" aria-label={t('Remove {name}', { name: x.name })} title={t('Remove')} onClick={() => keep(list.filter((y) => y !== x))}><X size={15} /></button></div>)}</div>}
    </Dialog>
  )
}

function GifPicker({ onClose, onPick }: { onClose: () => void; onPick: (g: Gif) => void }): ReactNode {
  const { me } = useStore()
  const [q, setQ] = useState(''), [list, setList] = useState<Gif[] | null>(null), [problem, setProblem] = useState('')
  useEffect(() => {
    if (!me!.giphy) return
    let live = true
    const wait = setTimeout(() => { call<Gif[]>('gifs', q).then((g) => { if (live) { setList(g); setProblem('') } }, (e: Error) => { if (live) setProblem(e.message) }) }, q ? 300 : 0)
    return () => { live = false; clearTimeout(wait) }
  }, [q, me!.giphy])
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', esc, true)
    return () => window.removeEventListener('keydown', esc, true)
  }, [])
  useOutside(true, '.gifs, .gif-key', onClose)
  return (
    <div className="gifs" role="dialog" aria-label={t('Send a GIF')}>
      {!me!.giphy ? <Empty small art={<Scene name="party" width={170} />} title={t('GIFs need a key')}><p>{t('Giphy gives you one for free. Add it once and you\'re set.')}</p><button className="button primary" onClick={() => { onClose(); show({ settings: 'gifs' }) }}>{t('Add the key')}</button></Empty>
        : <><label className="searchbox"><input autoFocus placeholder={t('Search GIFs')} aria-label={t('Search GIFs')} value={q} onChange={(e) => setQ(e.target.value)} /></label>
          {problem ? <p className="alert">{t(problem)}</p> : !list ? <span className="loading center" /> : list.length ? <div className="gif-wall"><div>{list.map((g) => <button key={g.id} title={g.title} aria-label={g.title || t('GIF')} onClick={() => onPick(g)}><img src={g.preview} alt="" loading="lazy" style={{ aspectRatio: `${g.width} / ${g.height}` }} /></button>)}</div></div> : <p className="muted center">{t('Nothing. Try another word.')}</p>}
          <small>Powered by GIPHY</small></>}
    </div>
  )
}

function NewPoll({ s, channel, onClose }: { s: SpaceState; channel: string; onClose: () => void }): ReactNode {
  const [q, setQ] = useState(''), [o, setO] = useState(['', ''])
  const options = o.map((x) => x.trim()).filter(Boolean)
  return (
    <Dialog title={t('Let\'s vote on it')} onClose={onClose} foot={<><span className="grow" /><Button kind="primary" disabled={!q.trim() || options.length < 2} run={() => call('publish', s.id, { type: 'poll.create', channel, question: q, options, detail: '', capability: null, approval: false }).then(onClose)}>{t('Post it')}</Button></>}>
      <Field label={t('What\'s the question?')}><input autoFocus value={q} maxLength={500} onChange={(e) => setQ(e.target.value)} /></Field>
      <Field label={t('Options')}>{o.map((x, i) => <input key={i} value={x} maxLength={80} aria-label={t('Option {n}', { n: i + 1 })} placeholder={t('Option {n}', { n: i + 1 })} onChange={(e) => setO(o.map((y, k) => (k === i ? e.target.value : y)))} />)}</Field>
      {o.length < 8 && <button className="link" onClick={() => setO([...o, ''])}>{t('One more option')}</button>}
    </Dialog>
  )
}
