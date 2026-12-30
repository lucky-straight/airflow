// Three ways of looking back at a Space: every poll, every file, and everything that happened.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Bot, ChevronRight, Download, FileCode2, Folder, KanbanSquare, MessageCircle, Search, Settings2, UserRound, Vote } from 'lucide-react'
import type { Change, FileRef, SpaceEvent } from '../../../shared/events.ts'
import { amongAgents, atLeast, cleared, type Message, type SpaceState } from '../../../shared/reducer.ts'
import { locale, plural, t } from '../../../shared/i18n.ts'
import { gist } from '../../../shared/gif.ts'
import { ago, bytes, call, clock, each, isMine, levelOf, jumpTo, nameIn, needsMe, store } from '../store.ts'
import { Touched } from './activity.tsx'
import { Scene } from './art.tsx'
import { PollCard } from './chat.tsx'
import { Avatar, Choice, Dialog, Empty, Pick, PickBar, PickButton, ROLE, Select, usePicks, type Option } from './ui.tsx'
import { Sheet, sortOf, usePicture, viewFile, type Sort } from './viewer.tsx'

/** Everybody who did something, with their face. */
const whoList = (s: SpaceState, ids: string[]): Option[] => [{ value: '', label: t('Everybody') }, ...ids.map((a) => ({ value: a, label: nameIn(s, a), icon: <Avatar s={s} id={a} size={18} /> }))]
const where = (s: SpaceState, m: Message): string => `#${s.channels[m.channel]?.name ?? ''}`
/** How a poll ended, in a word or two. */
const ending = (m: Message): string => { const p = m.poll!; return p.status === 'closed' || p.result === null ? t('Nobody decided') : p.approval ? t(p.options[p.result]) : p.options[p.result] }
/** What still waits for an answer is in sight, ready to vote. What is over is a list, so that a thousand of them are as easy to look through as ten. */
export function Polls({ s }: { s: SpaceState }): ReactNode {
  const [show, setShow] = useState<'all' | 'open' | 'done'>('all'), [kind, setKind] = useState<'all' | 'polls' | 'asks'>('all'), [who, setWho] = useState(''), [room, setRoom] = useState(''), [q, setQ] = useState(''), [limit, setLimit] = useState(60), [more, setMore] = useState(6), picks = usePicks(), [seen, setSeen] = useState<string | null>(null)
  const all = s.messages.filter((m) => m.poll && !m.deleted), words = q.trim().toLowerCase()
  const fits = (m: Message): boolean => { const p = m.poll!; return !words || [p.question, ...p.options, p.detail, nameIn(s, m.author), where(s, m)].some((x) => x.toLowerCase().includes(words)) }
  const list = all.filter((m) => (kind === 'all' || m.poll!.approval === (kind === 'asks')) && (!who || m.author === who) && (!room || m.channel === room) && fits(m)).reverse()
  const open = list.filter((m) => m.poll!.status === 'open').sort((a, b) => Number(needsMe(s, b)) - Number(needsMe(s, a))), done = list.filter((m) => m.poll!.status !== 'open')
  const authors = [...new Set(all.map((m) => m.author))], rooms = [...new Set(all.map((m) => m.channel))], waiting = show !== 'done' ? open : [], over = show !== 'open' ? done : [], one = seen ? s.index.get(seen) : undefined
  const from = (m: Message): ReactNode => <button className="from" onClick={() => jumpTo(s.id, m)}><Avatar s={s} id={m.author} size={26} /><b>{nameIn(s, m.author)}</b><small>{where(s, m)} · {ago(m.ts)}</small></button>
  return (
    <div className="page"><header className="top"><h1>{t('Polls')}</h1>{all.length > 0 && <label className="searchbox slim"><Search size={14} /><input placeholder={t('Find a poll')} aria-label={t('Find a poll')} value={q} onChange={(e) => { setQ(e.target.value); setLimit(60) }} /></label>}<span className="grow" />
      {all.length > 0 && <>{rooms.length > 1 && <Select label={t('Channel')} value={room} options={[{ value: '', label: t('All channels') }, ...rooms.map((c) => ({ value: c, label: '#' + (s.channels[c]?.name ?? '') }))]} onChange={setRoom} />}<Select label={t('Who asked')} value={who} options={whoList(s, authors)} onChange={setWho} />
        <Choice label={t('Kind')} value={kind} options={[['all', t('All')], ['polls', t('Polls')], ['asks', t('Permissions')]]} onChange={setKind} />{all.some((m) => mayDrop(s, m)) && <PickButton p={picks} />}</>}</header>
      {all.length > 0 && <div className="chips" role="radiogroup" aria-label={t('State')}>{([['all', t('All'), list.length], ['open', t('Still open'), open.length], ['done', t('Decided'), done.length]] as const).map(([k, label, n]) => <button key={k} role="radio" aria-checked={show === k} onClick={() => setShow(k)}>{label}<em>{n}</em></button>)}</div>}
      {waiting.length > 0 && <div className="poll-wall">{waiting.slice(0, more).map((m) => <Pick key={m.id} p={picks} id={m.id} name={m.poll!.question} may={mayDrop(s, m)}><article>{from(m)}<PollCard s={s} m={m} /></article></Pick>)}</div>}
      {waiting.length > more && <button className="link more" onClick={() => setMore(more + 20)}>{t('Show {n} more that are open', { n: waiting.length - more })}</button>}
      {over.length > 0 && <div className="log past-polls">{over.slice(0, limit).map((m, i) => {
        const p = m.poll!, month = (x: Message): string => new Date(x.ts).toLocaleDateString(locale(), { month: 'long', year: 'numeric' }), votes = Object.keys(p.votes).length, no = p.approval && p.result === 2
        return <div key={m.id}>{(!i || month(over[i - 1]) !== month(m)) && <h2>{month(m)}</h2>}
          <Pick p={picks} id={m.id} name={m.poll!.question} may={mayDrop(s, m)}><button className="entry" title={p.question} onClick={() => setSeen(m.id)}><Avatar s={s} id={m.author} size={24} /><span><b>{p.question}</b><small>{nameIn(s, m.author)} · {where(s, m)} · {plural(votes, '{n} vote', '{n} votes')}</small></span><strong className={no ? 'no' : p.result === null || p.status === 'closed' ? 'none' : ''}>{ending(m)}</strong><time title={new Date(m.ts).toLocaleString(locale())}>{ago(m.ts)}</time></button></Pick></div>
      })}</div>}
      {over.length > limit && <button className="link more" onClick={() => setLimit(limit + 200)}>{t('Older')}</button>}
      {!waiting.length && !over.length && <Empty art={<Scene name="vote" width={270} />} title={all.length ? t('Nothing matches') : t('No polls yet')}><p>{all.length ? t('Try other filters.') : t('When somebody asks everybody to choose, or an agent needs a yes, you find it here forever.')}</p></Empty>}
      <PickBar p={picks} all={[...waiting, ...over].filter((m) => mayDrop(s, m)).map((m) => m.id)} note={t('Open ones close without an answer.')} remove={(ids) => each(ids, (id) => call('publish', s.id, { type: 'message.delete', target: id }))} />
      {one?.poll && <Dialog title={one.poll.approval ? t('Permission') : t('Poll')} onClose={() => setSeen(null)} foot={<><span className="grow" /><button className="button primary" onClick={() => { setSeen(null); jumpTo(s.id, one) }}><MessageCircle size={15} />{t('Show the message')}</button></>}><div className="poll-wall one"><article>{from(one)}<PollCard s={s} m={one} /></article></div></Dialog>}</div>
  )
}

/** Your own, what your agents wrote, or anything when you keep order in the Space. */
const mayDrop = (s: SpaceState, m: Message): boolean => isMine(m.author) || isMine(s.harnesses[m.author]?.owner ?? '') || atLeast(s, store.me!.id, 'moderator')
interface Thing { key: string; name: string; ts: number; author: string; m: Message; ref?: FileRef; change?: Change }
function things(s: SpaceState): Thing[] {
  const out = new Map<string, Thing>()
  for (const m of s.messages) {
    if (m.deleted) continue
    if (!cleared(s, m)) for (const f of m.files) out.set(m.id + f.blob, { key: m.id + f.blob, name: f.name, ts: m.ts, author: m.author, m, ref: f })
    // Only the last version of a file counts.
    for (const f of m.work?.files ?? []) { const key = m.author + f.path; out.delete(key); out.set(key, { key, name: f.path.split('/').at(-1)!, ts: m.ts, author: m.author, m, change: f }) }
  }
  return [...out.values()].reverse()
}
/** True once it is about to come into sight, and from then on. */
function useNear(): [React.RefObject<HTMLElement | null>, boolean] {
  const ref = useRef<HTMLElement>(null), [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current; if (near || !el) return
    const o = new IntersectionObserver((l) => { if (l.some((x) => x.isIntersecting)) setNear(true) }, { root: el.closest('.page'), rootMargin: '300px' }); o.observe(el)
    return () => o.disconnect()
  }, [near])
  return [ref, near]
}
/** A picture is fetched when the reader gets there, not with the page. */
const Thumb = ({ f }: { f: FileRef }): ReactNode => { const [ref, near] = useNear(); return <span ref={ref} className="thumb">{near ? <Shown f={f} /> : <span className="bone" />}</span> }
const Shown = ({ f }: { f: FileRef }): ReactNode => { const { src, failed } = usePicture(f); return !src && !failed ? <span className="bone" /> : src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <Sheet name={f.name} size={58} /> }
/** The rest comes by itself on the way down. */
export function More({ run }: { run: () => void }): ReactNode {
  const [ref, near] = useNear()
  useEffect(() => { if (near) run() }, [near])
  return <button ref={ref as React.RefObject<HTMLButtonElement | null>} className="link more" onClick={run}>{t('Show more')}</button>
}
/** Folders that agents made, by name. What they send each other and what they change on a computer have one each, so that the files for people are not lost among theirs. */
const shelfOf = (s: SpaceState, x: Thing): string => (x.change ? '/made' : x.ref!.folder ? x.ref!.folder : amongAgents(s, x.m) ? '/agents' : '')
export function Files({ s }: { s: SpaceState }): ReactNode {
  const p = usePicks()
  const [folder, setFolder] = useState(''), [sort, setSort] = useState<'' | Sort>(''), [who, setWho] = useState(''), [q, setQ] = useState(''), [limit, setLimit] = useState(60)
  const all = things(s), words = q.trim().toLowerCase()
  // A search looks everywhere, also inside the folders.
  const flat = !!(words || sort || who), shelves = new Map<string, number>(); for (const x of all) { const k = shelfOf(s, x); if (k) shelves.set(k, (shelves.get(k) ?? 0) + 1) }
  const title = (k: string): string => (k === '/made' ? t('Made on a computer') : k === '/agents' ? t('Between agents') : k), own = (k: string): number => (k.startsWith('/') ? 1 : 0)
  const list = all.filter((x) => (flat || shelfOf(s, x) === folder) && (!sort || sortOf(x.name) === sort) && (!who || x.author === who) && (!words || (x.change?.path ?? x.name).toLowerCase().includes(words)))
  return (
    <div className="page"><header className="top"><h1>{t('Files')}</h1>{all.length > 0 && <label className="searchbox slim"><Search size={14} /><input placeholder={t('Find a file')} aria-label={t('Find a file')} value={q} onChange={(e) => setQ(e.target.value)} /></label>}<span className="grow" />
      {all.length > 0 && <><Select label={t('Who')} value={who} options={whoList(s, [...new Set(all.map((x) => x.author))])} onChange={setWho} />
        <Select<'' | Sort> label={t('Kind')} value={sort} options={[{ value: '', label: t('Every kind') }, { value: 'image', label: t('Pictures') }, { value: 'page', label: t('Web pages') }, { value: 'doc', label: t('Documents') }, { value: 'table', label: t('Tables') }, { value: 'code', label: t('Code and text') }, { value: 'other', label: t('Everything else') }]} onChange={setSort} />
        {all.some((x) => x.ref && mayDrop(s, x.m)) && <PickButton p={p} />}</>}</header>
      {!flat && folder && <div className="crumbs"><button className="link" onClick={() => { setFolder(''); setLimit(60) }}>{t('Files')}</button><ChevronRight size={14} /><b>{title(folder)}</b></div>}
      {!flat && !folder && shelves.size > 0 && <div className="shelves">{[...shelves].sort((a, b) => own(a[0]) - own(b[0]) || title(a[0]).localeCompare(title(b[0]))).map(([k, n]) => <button key={k} onClick={() => { setFolder(k); setLimit(60) }}><i>{k === '/made' ? <FileCode2 size={20} /> : k === '/agents' ? <Bot size={20} /> : <Folder size={20} />}</i><span><b title={title(k)}>{title(k)}</b><small>{plural(n, '{n} file', '{n} files')}</small></span></button>)}</div>}
      {list.length > 0 && <div className="wall">{list.slice(0, limit).map((x) => (
        <Pick key={x.key} p={p} id={x.key} name={x.name} may={!!x.ref && mayDrop(s, x.m)}><article>{x.ref ? <button className={`tile is-${sortOf(x.name)}`} title={x.name} onClick={() => viewFile(x.ref!)}><span className="look-at">{sortOf(x.name) === 'image' ? <Thumb f={x.ref} /> : <Sheet name={x.name} size={58} />}</span><b>{x.name}</b><small>{bytes(x.ref.size)}</small></button>
          : <div className="tile made"><Touched agent={x.author} f={x.change!} /></div>}
        <button className="from" onClick={() => jumpTo(s.id, x.m)} title={t('Show the message')}><Avatar s={s} id={x.author} size={20} /><span>{nameIn(s, x.author)}</span><time>{ago(x.ts)}</time></button></article></Pick>))}</div>}
      <PickBar p={p} all={list.filter((x) => x.ref && mayDrop(s, x.m)).map((x) => x.key)} note={t('The message that carried a file goes with it.')} remove={(keys) => each([...new Set(list.filter((x) => keys.includes(x.key)).map((x) => x.m.id))], (id) => call('publish', s.id, { type: 'message.delete', target: id }))} />
      {list.length > limit && <More key={limit} run={() => setLimit(limit + 60)} />}
      {!list.length && (flat || folder || !shelves.size) && <Empty art={<Scene name="files" width={270} />} title={all.length ? t('Nothing matches') : t('No files yet')}><p>{all.length ? t('Try other filters.') : t('Everything that people and agents send or make ends up here, ready to open.')}</p></Empty>}</div>
  )
}

type Kind = 'talk' | 'agents' | 'choices' | 'board' | 'people' | 'rules'
const KINDS: [Kind, string, ReactNode][] = [['talk', 'Messages', <MessageCircle size={15} />], ['agents', 'Agents', <Bot size={15} />], ['choices', 'Decisions', <Vote size={15} />], ['board', 'Board', <KanbanSquare size={15} />], ['people', 'People', <UserRound size={15} />], ['rules', 'Settings', <Settings2 size={15} />]]
const COLUMN: Record<string, string> = { backlog: 'Someday', todo: 'Up next', doing: 'Cooking', review: 'Take a look', done: 'Done' }
/** One line about an event, in words. */
export function tell(s: SpaceState, e: SpaceEvent): { kind: Kind; text: string; more?: string; message?: string } {
  const b = e.body, agent = !!s.harnesses[e.author], n = (id: string): string => nameIn(s, id)
  const talk = agent ? 'agents' as const : 'talk' as const
  const about = (id: string): string => { const m = s.index.get(id); return m && !m.deleted ? gist(m.text) : '' }
  switch (b.type) {
    case 'space.create': return { kind: 'rules', text: t('started this Space') }
    case 'space.update': return { kind: 'rules', text: b.settings && !b.name ? t('changed the rules of the Space') : t('changed the settings of the Space') }
    case 'member.join': return { kind: 'people', text: t('joined') }
    case 'member.update': return { kind: 'people', text: t('changed name or picture') }
    case 'member.leave': return { kind: 'people', text: t('left') }
    case 'member.remove': return { kind: 'people', text: t('removed {name}', { name: n(b.user) }) }
    case 'member.role': return { kind: 'people', text: t('made {name} {role}', { name: n(b.user), role: t(ROLE[b.role]) }) }
    case 'key.rotate': return { kind: 'rules', text: t('changed the encryption key') }
    case 'channel.create': return { kind: 'rules', text: t('opened #{name}', { name: b.name }) }
    case 'channel.update': return { kind: 'rules', text: b.archived ? t('archived #{name}', { name: s.channels[b.channel]?.name ?? '' }) : t('edited #{name}', { name: s.channels[b.channel]?.name ?? '' }) }
    case 'message.send': { const m = s.index.get(e.id), room = s.channels[b.channel]?.name ?? ''; return m?.deleted ? { kind: talk, text: t('wrote a message in #{room}, later deleted', { room }) } : { kind: talk, text: b.files.length ? plural(b.files.length, 'sent a file in #{room}', 'sent {n} files in #{room}', { room }) : t('wrote in #{room}', { room }), more: b.files.length ? b.files.map((f) => f.name).join(', ') : gist(b.text), message: e.id } }
    case 'message.edit': return { kind: talk, text: t('edited a message'), more: about(b.target), message: b.target }
    case 'message.delete': return { kind: talk, text: t('deleted a message') }
    case 'message.read': return { kind: talk, text: t('read the chat') }
    case 'message.react': return { kind: talk, text: t('reacted {emoji}', { emoji: b.emoji }), more: about(b.target), message: b.target }
    case 'message.pin': return { kind: talk, text: b.on ? t('pinned a message') : t('unpinned a message'), more: about(b.target), message: b.target }
    case 'poll.create': return { kind: 'choices', text: b.approval ? t('asked for permission') : t('started a poll'), more: s.index.get(e.id)?.deleted ? '' : b.question, message: e.id }
    case 'poll.vote': { const p = s.index.get(b.poll)?.poll; return { kind: 'choices', text: t('voted {option}', { option: p?.approval ? t(p.options[b.option]) : p?.options[b.option] ?? '' }), more: about(b.poll), message: b.poll } }
    case 'poll.close': return { kind: 'choices', text: t('closed a poll'), more: about(b.poll), message: b.poll }
    case 'harness.add': return { kind: 'agents', text: t('plugged in {name}', { name: b.config.name }) }
    case 'harness.update': return { kind: 'agents', text: t('changed the rules of {name}', { name: b.config.name }) }
    case 'harness.remove': return { kind: 'agents', text: t('unplugged {name}', { name: n(b.harness) }) }
    case 'harness.repo': return { kind: 'agents', text: b.repo ? t('started working on {repo}', { repo: b.repo }) : t('stopped sharing its repo') }
    case 'task.create': return { kind: 'board', text: t('added a card'), more: b.title }
    case 'task.update': return { kind: 'board', text: b.patch.column ? t('moved a card to {column}', { column: t(COLUMN[b.patch.column]) }) : t('updated a card'), more: s.tasks[b.task]?.title }
    case 'task.delete': return { kind: 'board', text: t('removed a card') }
    case 'milestone.create': return { kind: 'board', text: t('set a goal'), more: b.title }
    case 'milestone.delete': return { kind: 'board', text: t('removed a goal') }
    case 'repo.add': return { kind: 'rules', text: t('added the repo {repo}', { repo: b.repo }) }
    case 'repo.remove': return { kind: 'rules', text: t('removed the repo {repo}', { repo: b.repo }) }
    case 'member.perms': return { kind: 'people', text: t('changed the permissions of {name}', { name: n(b.user) }) }
    case 'harness.limits': return { kind: 'agents', text: b.limits ? t('set limits for {name}', { name: n(b.harness) }) : t('removed the limits of {name}', { name: n(b.harness) }) }
    case 'channel.access': return { kind: 'rules', text: t('changed who gets in #{name}', { name: s.channels[b.channel]?.name ?? '' }) }
    case 'sealed': return { kind: talk, text: t('wrote in a locked channel') }
    case 'page.write': return { kind: 'board', text: b.page ? t('changed a page of the wiki') : t('wrote a page of the wiki'), more: b.title }
    case 'page.delete': return { kind: 'board', text: t('deleted a page of the wiki') }
    case 'skill.put': return { kind: 'agents', text: b.skill ? t('changed what agents learn') : t('taught something new'), more: b.name }
    case 'skill.delete': return { kind: 'agents', text: t('removed something agents had learnt') }
  }
}
/** What happened in a channel that you may not read stays there. Who read what is under the messages. */
const hidden = (s: SpaceState, e: SpaceEvent): boolean => { const b = e.body, c = 'channel' in b && (b.type === 'message.send' || b.type === 'poll.create') ? b.channel : null; return b.type === 'message.read' || (!!c && levelOf(s, c) === 'none') }
export function Log({ s }: { s: SpaceState }): ReactNode {
  const [kind, setKind] = useState<Kind | ''>(''), [who, setWho] = useState(''), [q, setQ] = useState(''), [limit, setLimit] = useState(150)
  const words = q.trim().toLowerCase(), events = (store.logs.get(s.id) ?? []).filter((e) => !hidden(s, e))
  const all = events.filter((e) => !who || e.author === who).map((e) => ({ e, x: tell(s, e) })).filter(({ e, x }) => (!kind || x.kind === kind) && (!words || `${nameIn(s, e.author)} ${x.text} ${x.more ?? ''}`.toLowerCase().includes(words))).reverse()
  const shown = all.slice(0, limit)
  const save = (): void => {
    const text = all.toReversed().map(({ e, x }) => `${new Date(e.ts).toISOString()}\t${nameIn(s, e.author)}\t${x.text}${x.more ? `\t${x.more.replace(/\s+/g, ' ')}` : ''}`).join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = `${s.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-log.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
  }
  return (
    <div className="page"><header className="top"><h1>{t('Log')}</h1><label className="searchbox slim"><Search size={14} /><input placeholder={t('Search the log')} aria-label={t('Search the log')} value={q} onChange={(e) => setQ(e.target.value)} /></label><span className="grow" />
      <Select label={t('Who')} value={who} options={whoList(s, [...new Set(events.map((e) => e.author))])} onChange={setWho} /><button className="button" onClick={save}><Download size={14} />{t('Save as text')}</button></header>
      <div className="chips" role="radiogroup" aria-label={t('Kind')}><button role="radio" aria-checked={!kind} onClick={() => setKind('')}>{t('Everything')}</button>{KINDS.map(([k, label, icon]) => <button key={k} role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>{icon}{t(label)}</button>)}</div>
      <div className="log">{shown.map(({ e, x }, i) => {
        const day = new Date(e.ts).toDateString(), before = shown[i - 1] && new Date(shown[i - 1].e.ts).toDateString(), m = x.message ? s.index.get(x.message) : undefined
        return <div key={e.id}>{day !== before && <h2>{new Date(e.ts).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })}</h2>}
          <button className="entry" disabled={!m || m.deleted} onClick={() => m && jumpTo(s.id, m)}><time title={new Date(e.ts).toLocaleString(locale())}>{clock(e.ts)}</time><i className={`is-${x.kind}`}>{KINDS.find((k) => k[0] === x.kind)![2]}</i><Avatar s={s} id={e.author} size={22} /><span><b>{isMine(e.author) ? t('You') : nameIn(s, e.author)}</b> {x.text}{x.more && <em>{x.more}</em>}</span></button></div>
      })}</div>
      {all.length > limit && <button className="link more" onClick={() => setLimit(limit + 300)}>{t('Older')}</button>}
      {!all.length && <Empty art={<Scene name="search" width={240} />} title={t('Nothing matches')}><p>{t('Try other filters.')}</p></Empty>}</div>
  )
}
