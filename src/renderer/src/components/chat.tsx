import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Archive, ArrowDown, AtSign, Bot, Check, CheckCheck, Clock, CornerUpLeft, Eye, FileUp, FileX2, Lock, PanelRight, Pencil, Pin, PinOff, Plug, ShieldCheck, SmilePlus, Trash2, UserPlus } from 'lucide-react'
import { EMOJI } from '../../../shared/events.ts'
import { atLeast, calledBy, cleared, eligibleVoters, has, inChannel, mayIn, mayInstruct, readersOf, votesNeeded, worksIn, type Harness, type Message, type SpaceState } from '../../../shared/reducer.ts'
import { splitMentions } from '../../../shared/mentions.ts'
import { lineBreaks } from '../../../shared/breaks.ts'
import { gifIn, gist } from '../../../shared/gif.ts'
import { isCommand, isLocal } from '../../../shared/commands.ts'
import { language, locale, plural, t } from '../../../shared/i18n.ts'
import { act, agentsOf, aroundOf, call, cooks, changed, chatInSight, clock, go, inviteIn, isMine, isNews, jumpTo as goTo, isRequest, levelOf, liveOf, markRead, moodOf, nameIn, narrow, needsMe, openSite, peerOf, pref, prefill, present, publish, readUpTo, roomOf, setPref, show, spaceName, store, toast, unread, useStore, WEB } from '../store.ts'
import { Avatar, Button, Choice, CodeBox, Dialog, Dot, Empty, ROLE } from './ui.tsx'
import { Crew, Scene } from './art.tsx'
import { AtWork, Backstage, Sleepers, Trace, Typing } from './activity.tsx'
import { Attachment, sortOf } from './viewer.tsx'
import { Composer } from './compose.tsx'
import { Receipts, Shut } from './people.tsx'

/** Marks @names inside text, leaving code and links alone. */
const rehypeMentions = (s: SpaceState) => () => (tree: any): void => {
  const walk = (n: any): void => {
    if (!n.children || ['code', 'pre', 'a'].includes(n.tagName)) return
    n.children = n.children.flatMap((c: any) => {
      if (c.type !== 'text') { walk(c); return [c] }
      return splitMentions(s, c.value).map((p) => (typeof p === 'string' ? { type: 'text', value: p } : { type: 'element', tagName: 'span', properties: { className: ['mention', isMine(p.id) ? 'me' : ''] }, children: [{ type: 'text', value: '@' + p.name }] }))
    })
  }
  walk(tree)
}
// The highlighter knows many languages and weighs a lot, so it is loaded with the first piece of code.
let highlight: any = null
const plain = (n: any): string => (n.type === 'text' ? n.value : (n.children ?? []).map(plain).join(''))
const langIn = (pre: any): string | null => ([pre.children?.[0]?.properties?.className ?? []].flat().map(String).find((c) => c.startsWith('language-'))?.slice(9) ?? null)
/** `lang` is there because of the memo: without it the buttons would keep the old language. */
const Text = memo(function Text({ s, text, author }: { s: SpaceState; text: string; lang: string; author: string }): ReactNode {
  const code = text.includes('```')
  const [, ready] = useState(!!highlight)
  useEffect(() => { if (code && !highlight) void import('rehype-highlight').then((m) => { highlight = m.default; ready(true) }) }, [code])
  return (
    <div className="md">
      <Markdown remarkPlugins={[remarkGfm, lineBreaks]} rehypePlugins={[...(code && highlight ? [[highlight, { detect: false }] as [any, object]] : []), rehypeMentions(s)]}
        components={{ a: ({ href, children }) => inviteIn(href) ? <button className="button small" onClick={() => { store.link = inviteIn(href); changed() }}><UserPlus size={14} />{t('Open the invite')}</button> : <a href={href} target="_blank" rel="noreferrer" onClick={(e) => { if (href && isLocal(href)) { e.preventDefault(); if (WEB) toast('That page runs on a computer. Open it there', true); else openSite(href) } }}>{children}</a>, img: ({ src, alt }) => <a href={String(src)} target="_blank" rel="noreferrer">{alt || t('image')}</a>, pre: ({ children, node }) => <CodeBox text={plain(node).replace(/\n$/, '')} run={!WEB && isCommand(langIn(node), plain(node)) ? (seen) => import('./terminal.tsx').then((m) => m.runCommand(s, author, plain(node), seen)) : undefined}>{children}</CodeBox> }}>{text}</Markdown>
    </div>
  )
}, (a, b) => a.text === b.text && a.lang === b.lang)

/** The people who picked something, face first. */
const Faces = ({ s, who, size = 20 }: { s: SpaceState; who: string[]; size?: number }): ReactNode => (who.length ? <span className="voters" title={who.map((v) => (isMine(v) ? t('You') : nameIn(s, v))).join(', ')}>{who.slice(0, 6).map((v) => <Avatar key={v} s={s} id={v} size={size} />)}{who.length > 6 && <b>+{who.length - 6}</b>}</span> : null)

export function PollCard({ s, m }: { s: SpaceState; m: Message }): ReactNode {
  const p = m.poll!, me = store.me!.id
  const voters = eligibleVoters(s, p, m.author)
  const need = votesNeeded(p.rule, voters.length)
  const open = p.status === 'open', allowed = open && voters.includes(me)
  const pickers = (o: number): string[] => voters.filter((v) => p.votes[v] === o), count = (o: number): number => pickers(o).length
  const rule = p.rule.mode === 'first' ? t('First vote wins') : p.approval ? t('Needs {n} yeses', { n: need }) : t('First one to {n} votes wins', { n: need })
  const who = p.rule.voters === 'harness-owner' ? voters.some(isMine) ? t('it\'s your call') : voters.length > 1 ? t('its owner or an admin decides') : t('{name} decides', { name: voters.map((v) => nameIn(s, v)).join('') || t('the owner') }) : t({ member: 'everybody votes', moderator: 'moderators vote', admin: 'admins vote', owner: 'the owner votes' }[p.rule.voters])
  const said = voters.filter((v) => (p.result === 2 ? p.votes[v] === 2 : v in p.votes && p.votes[v] !== 2))
  const outcome = p.status === 'closed' ? t('Closed, nobody decided') : p.result === null ? null : p.options[p.result]
  return (
    <section className={`poll ${p.approval ? 'approval' : ''} ${p.status} ${p.approval && p.result === 2 ? 'denied' : ''}`}>
      <div className="poll-top"><span className="tag">{p.approval ? `${t('Can I?')}${p.capability ? ` (${t(p.capability)})` : ''}` : t('Poll')}</span><Dot state={open ? 'pending' : p.status === 'closed' ? 'offline' : 'done'} /></div>
      {m.files.length > 0 && !cleared(s, m) && <div className={`exhibits ${m.files.length > 1 ? 'many' : ''}`}>{m.files.map((f) => <figure key={f.blob}><Attachment f={f} />{m.files.length > 1 && sortOf(f.name) === 'image' && <figcaption title={f.name}>{f.name}</figcaption>}</figure>)}</div>}
      <h4>{p.question}</h4>
      {p.detail && (p.approval ? <CodeBox text={p.detail} copy={false} limit={8} /> : <Text s={s} text={p.detail} lang={language()} author={m.author} />)}
      {p.approval
        ? open && allowed
          ? <div className="row">{p.options.map((o, i) => <Button key={o} kind={(i === 0 ? 'primary' : i === 2 ? 'danger' : '') + (p.votes[me] === i ? ' picked' : '')} run={() => call('publish', s.id, { type: 'poll.vote', poll: p.id, option: i })}>{t(o)}<Faces s={s} who={pickers(i)} size={18} /></Button>)}</div>
          : outcome ? <p className="outcome">{p.status === 'decided' ? t(['Approved', 'Approved for 1 hour', 'Denied'][p.result!]) : outcome}{p.status === 'decided' && <><Faces s={s} who={said} /><span className="cut-line">{said.map((v) => (isMine(v) ? t('You') : nameIn(s, v))).join(', ')}</span></>}</p> : <Faces s={s} who={voters.filter((v) => v in p.votes)} />
        : <div className="options">{p.options.map((o, i) => (
          <button key={i} disabled={!allowed} aria-pressed={p.votes[me] === i} className={(p.votes[me] === i ? 'mine ' : '') + (p.result === i ? 'won' : '')} onClick={() => void publish(s.id, { type: 'poll.vote', poll: p.id, option: i })}>
            <i style={{ width: `${(count(i) / Math.max(need, ...p.options.map((_, k) => count(k)), 1)) * 100}%` }} /><span>{o}</span><Faces s={s} who={pickers(i)} /><em>{count(i) || ''}</em>
          </button>))}</div>}
      <footer><span>{open ? `${rule}, ${who}` : p.approval ? '' : outcome && p.status === 'decided' ? t('It\'s {what}', { what: outcome }) : outcome}</span>
        {open && (isMine(m.author) || isMine(s.harnesses[m.author]?.owner ?? '') || atLeast(s, me, 'moderator')) && <button className="link" onClick={() => void publish(s.id, { type: 'poll.close', poll: p.id })}>{t('Close')}</button>}</footer>
    </section>
  )
}

/** The people who answered an agent. A face takes you to what they wrote last. */
function Repliers({ s, replies, onJump }: { s: SpaceState; replies: Message[]; onJump: (id: string) => void }): ReactNode {
  const people = [...new Map(replies.map((r) => [r.author, r])).values()].reverse()
  const names = people.map((r) => (isMine(r.author) ? t('You') : nameIn(s, r.author))), more = names.length - 2
  return (
    <div className="repliers"><span className="faces">{people.slice(0, 6).map((r) => <button key={r.author} title={isMine(r.author) ? t('See what you said') : t('See what {name} said', { name: nameIn(s, r.author) })} aria-label={isMine(r.author) ? t('See what you said') : t('See what {name} said', { name: nameIn(s, r.author) })} onClick={() => onJump(r.id)}><Avatar s={s} id={r.author} size={24} /></button>)}</span>
      <span title={names.join(', ')}>{more > 0 ? t('{names} and {n} more replied', { names: names.slice(0, 2).join(', '), n: more }) : names.length > 1 ? t('{a} and {b} replied', { a: names[0], b: names[1] }) : isMine(people[0].author) ? t('You replied') : t('{name} replied', { name: names[0] })}</span></div>
  )
}
function EditForm({ s, m, onDone }: { s: SpaceState; m: Message; onDone: () => void }): ReactNode {
  const [text, setText] = useState(m.text), touch = matchMedia('(pointer: coarse)').matches
  return (
    <form className="edit" onSubmit={(e) => { e.preventDefault(); if (text.trim() && text !== m.text) void publish(s.id, { type: 'message.edit', target: m.id, text }); onDone() }}>
      <textarea autoFocus value={text} rows={Math.min(10, text.split('\n').length + 1)} onFocus={(e) => e.target.setSelectionRange(text.length, text.length)} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') onDone(); if (e.key === 'Enter' && !e.shiftKey && !touch && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form!.requestSubmit() } }} />{touch ? <div className="row"><button type="submit" className="button small primary">{t('Save')}</button><button type="button" className="button small" onClick={onDone}>{t('Never mind')}</button></div> : <small>{t('Enter saves, Esc forgets it')}</small>}</form>
  )
}
/** Whether the others read what you wrote. One press says who, and at what time. */
function Ticks({ s, m }: { s: SpaceState; m: Message }): ReactNode {
  const [open, setOpen] = useState(false), who = store.waiting.has(m.id) ? null : readersOf(s, m)
  if (!who || who.read.length + who.not.length === 0) return null
  const n = who.read.length, all = !who.not.length, when = (at: number): string => (new Date(at).toDateString() === new Date().toDateString() ? clock(at) : `${new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}, ${clock(at)}`)
  const label = !n ? t('Not read yet') : s.kind === 'dm' ? t('Read at {time}', { time: when(who.read[0].at) }) : all ? t('Everybody read it') : t('Read by {n} of {all}', { n, all: n + who.not.length })
  return <><button className={`ticks ${all ? 'all' : ''}`} title={label} aria-label={label} onClick={() => setOpen(true)}>{n ? <CheckCheck size={15} /> : <Check size={15} />}{n > 0 && !all && <span>{n}</span>}</button>
    {open && createPortal(<Dialog title={t('Who read it')} onClose={() => setOpen(false)}>
      {n > 0 && <div className="people">{who.read.map((r) => <div key={r.id}><Avatar s={s} id={r.id} size={32} /><span className="cut-line">{nameIn(s, r.id)}</span><time title={new Date(r.at).toLocaleString(locale())}>{when(r.at)}</time></div>)}</div>}
      {who.not.length > 0 && <><h3>{t('Not yet')}</h3><div className="people">{who.not.map((id) => <div key={id}><Avatar s={s} id={id} size={32} /><span className="cut-line">{nameIn(s, id)}</span></div>)}</div></>}
      <p className="muted">{t('An Airflow older than 0.1.23 does not say what was read.')}</p></Dialog>, document.body)}</>
}
function Bubble({ s, m, first, replies, editing, onEdit, onReply, onJump }: { s: SpaceState; m: Message; first: boolean; replies: Message[] | undefined; editing: boolean; onEdit: (on: boolean) => void; onReply: () => void; onJump: (id: string) => void }): ReactNode {
  const mine = isMine(m.author), h = s.harnesses[m.author], me = store.me!.id, role = s.members[m.author]?.role
  const [picker, setPicker] = useState<'' | 'above' | 'below'>(''), [tapped, setTapped] = useState(false)
  const gone = cleared(s, m), quoted = m.replyTo ? s.index.get(m.replyTo) : null, gif = gifIn(m.text), pinned = s.pins.includes(m.id)
  const words = gif ? <img className="gif" src={gif} alt="GIF" loading="lazy" decoding="async" /> : m.text && <div className="bubble"><Text s={s} text={m.text} lang={language()} author={m.author} /></div>
  // What somebody says about a picture goes under it, as one piece.
  const captioned = !gone && !gif && !!m.text && m.files.some((f) => sortOf(f.name) === 'image')
  const deletable = mine || isMine(h?.owner ?? '') || atLeast(s, me, 'moderator')
  return (
    <article id={'m-' + m.id} onMouseLeave={() => { setPicker(''); setTapped(false) }} onClick={(e) => { if (narrow.matches && !(e.target as Element).closest('button, a, input, textarea, .codebox')) setTapped(!tapped) }} className={`msg ${store.waiting.has(m.id) ? 'waits' : ''} ${tapped ? 'tapped' : ''} ${mine ? 'mine' : ''} ${h ? 'bot' : ''} ${first ? 'first' : ''}`}>
      {!mine && <div className={`who ${m.with.length ? 'crowd' : ''}`}>{first && <Avatar s={s} id={m.author} size={34} />}{first && m.with.slice(0, 3).map((x) => <Avatar key={x} s={s} id={x} size={22} />)}</div>}
      <div className="col">
        {first && !mine && <div className="by"><b title={[m.author, ...m.with].map((x) => nameIn(s, x)).join(', ')}>{m.with.length ? t('{a} and {b}', { a: [m.author, ...m.with].slice(0, -1).map((x) => nameIn(s, x)).join(', '), b: nameIn(s, m.with.at(-1)!) }) : nameIn(s, m.author)}</b>{h ? <span className="tag">{m.with.length ? t('worked it out together') : h.owner === me ? t('your agent') : t('{name}\'s agent', { name: nameIn(s, h.owner) })}</span> : s.kind === 'team' && role && role !== 'member' && <span className={`role ${role}`}>{t(ROLE[role])}</span>}</div>}
        {pinned && <span className="pinned"><Pin size={12} />{t('Pinned')}</span>}
        {quoted && !quoted.deleted && <button className="quote" onClick={() => onJump(quoted.id)}><b>{nameIn(s, quoted.author)}</b> {gist(quoted.text) || quoted.files[0]?.name}</button>}
        <div className="line">
          {m.poll ? <PollCard s={s} m={m} /> : editing ? <EditForm s={s} m={m} onDone={() => onEdit(false)} />
            : <div className="stack">{!captioned && words}{gone ? <p className="gone"><FileX2 size={14} />{plural(m.files.length, 'It had a file, cleared away by now', 'It had {n} files, cleared away by now')}</p> : [true, false].map((pic) => m.files.filter((f) => (sortOf(f.name) === 'image') === pic)).map((some, i) => { const box = some.length > 0 && <div key={i} className={i || some.length < 2 ? 'files' : `files album ${some.length > 4 ? 'three' : ''} ${some.length === 3 ? 'lead' : ''}`}>{some.map((f) => <Attachment key={f.blob} f={f} />)}</div>; return !i && captioned ? <div key="captioned" className="captioned">{box}{words}</div> : box })}</div>}
          <div className={`meta ${picker ? 'held' : ''}`}>{mine && <Ticks s={s} m={m} />}<time title={new Date(m.ts).toLocaleString(locale())}>{store.waiting.has(m.id) ? <Clock className="unsent" size={13} aria-label={t('Waiting for the connection')} /> : null}{clock(m.ts)}{m.edited && `, ${t('edited')}`}</time>
            {!editing && <div className="tools">
              {mayIn(s, me, m.channel, 'react') && <button className="icon" title={t('React')} aria-label={t('React')} aria-expanded={!!picker} onClick={(e) => setPicker(picker ? '' : e.currentTarget.getBoundingClientRect().top < 160 ? 'below' : 'above')}><SmilePlus size={16} /></button>}
              {!m.side && !s.channels[m.channel].agents && levelOf(s, m.channel) === 'write' && <button className="icon" title={t('Reply')} aria-label={t('Reply')} onClick={onReply}><CornerUpLeft size={16} /></button>}
              {atLeast(s, me, 'member') && <button className="icon" title={pinned ? t('Unpin') : t('Pin')} aria-label={pinned ? t('Unpin') : t('Pin')} aria-pressed={pinned} onClick={() => void publish(s.id, { type: 'message.pin', target: m.id, on: !pinned })}>{pinned ? <PinOff size={15} /> : <Pin size={15} />}</button>}
              {mine && !m.poll && !gif && levelOf(s, m.channel) === 'write' && <button className="icon" title={t('Edit')} aria-label={t('Edit')} onClick={() => onEdit(true)}><Pencil size={15} /></button>}
              {deletable && <button className="icon" title={t('Delete')} aria-label={t('Delete')} onClick={() => void publish(s.id, { type: 'message.delete', target: m.id })}><Trash2 size={15} /></button>}
              {picker && <div className={`picker ${picker}`} onWheel={(e) => { if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY }}>{EMOJI.map((e) => <button key={e} aria-label={t('React with {emoji}', { emoji: e })} onClick={() => { setPicker(''); void publish(s.id, { type: 'message.react', target: m.id, emoji: e }) }}>{e}</button>)}</div>}
            </div>}</div>
        </div>
        {m.work && <Trace agent={m.author} w={m.work} />}
        {Object.keys(m.reactions).length > 0 && <div className="reactions">{Object.entries(m.reactions).map(([e, who]) => <button key={e} className={who.includes(me) ? 'on' : ''} title={who.map((w) => nameIn(s, w)).join(', ')} onClick={() => void publish(s.id, { type: 'message.react', target: m.id, emoji: e as (typeof EMOJI)[number] })}>{e} {who.length}</button>)}</div>}
        {h && replies && <Repliers s={s} replies={replies} onJump={onJump} />}
      </div>
    </article>
  )
}

/** What happened while nobody was looking, in one glance. */
function Recap({ s, news, onJump }: { s: SpaceState; news: Message[]; onJump: (id: string) => void }): ReactNode {
  const people = [...new Set(news.map((m) => m.author))], mentions = news.filter((m) => m.mentions.includes(store.me!.id)), asks = news.filter((m) => needsMe(s, m))
  const touched = new Set(news.flatMap((m) => m.work?.files.map((f) => f.path) ?? [])).size, sent = news.reduce((n, m) => n + m.files.length, 0)
  const say = [touched && plural(touched, '{n} file changed', '{n} files changed'), sent && plural(sent, '{n} file sent', '{n} files sent')].filter((x) => typeof x === 'string')
  return (
    <section className="recap"><Faces s={s} who={people} size={28} /><div><b>{t('While you were away')}</b><p>{[plural(news.length, '{n} new message', '{n} new messages'), ...say].join(', ')}</p></div>
      {mentions.length > 0 && <button className="button small" onClick={() => onJump(mentions[0].id)}><AtSign size={13} />{plural(mentions.length, '{n} mentions you', '{n} mention you')}</button>}
      {asks.length > 0 && <button className="button small" onClick={() => onJump(asks[0].id)}><Dot state="pending" />{plural(asks.length, '{n} needs you', '{n} need you')}</button>}</section>
  )
}

const IDEAS = [
  ['👋', 'Show me around', 'have a look at this project and explain it to me like I just joined'], ['🐛', 'Find me a bug', 'look for a bug that nobody noticed yet and tell me about it before you fix it'],
  ['🧹', 'Tidy something up', 'find one messy corner of the code and tell me how you would clean it'], ['🗺️', 'Plan the week', 'look at what is open in this project and put the next steps on the board']
] as const

export const Chat = (p: { s: SpaceState; channel: string; quests: ReactNode }): ReactNode => (isRequest(p.s) ? <Request {...p} /> : levelOf(p.s, p.channel) === 'none' ? <Shut {...p} /> : <Conversation {...p} />)

function Request({ s, channel }: { s: SpaceState; channel: string }): ReactNode {
  return <div className="page"><Empty art={<Scene name="mail" />} title={t('{name} wants to chat', { name: spaceName(s) })}><p>{t('Here\'s the first message. Nobody finds out you saw it until you accept.')}</p>{s.messages.filter((m) => m.channel === channel && !m.deleted).map((m) => <blockquote key={m.id}>{m.text}</blockquote>)}<div className="row"><Button kind="primary" run={() => call('acceptDirect', s.id)}>{t('Sure, let\'s chat')}</Button><Button run={() => call('leave', s.id)}>{t('Nah')}</Button></div></Empty></div>
}
const carries = (e: DragEvent): boolean => e.dataTransfer.types.includes('Files')
/** Where to start reading: the first message that nobody read yet, with enough before it to scroll back. In a channel never opened that is its first message, unless there is a whole history. */
const MOST = 1000
/** How many messages before an agent made room in its memory stay in sight, for whoever reads. */
const KEPT = 10
/** The first message that is not folded away: what came before the last time an agent made room in its memory. */
const tidied = (s: SpaceState, all: Message[], first: string | null): number => {
  if (s.settings.tidy === false) return 0
  const at = Math.max(0, all.findLastIndex((m) => m.fresh) - KEPT), i = first ? all.findIndex((m) => m.id === first) : -1
  return i < 0 ? at : Math.min(at, i)
}
function beginning(s: SpaceState, channel: string): { from: number; until: number; first: string | null; limit: number } {
  const from = readUpTo(s, channel), all = s.messages.filter((m) => m.channel === channel && !m.side && !m.deleted), i = all.findIndex((m) => m.seq > from && isNews(m)), at = Math.max(i, all.length - MOST)
  return { from, until: s.seq, ...(i < 0 || (!from && all.length > 150) ? { first: null, limit: 150 } : { first: all[at].id, limit: Math.max(150, all.length - at + 20) }) }
}
function Conversation({ s, channel, quests }: { s: SpaceState; channel: string; quests: ReactNode }): ReactNode {
  const { jumpTo, nav } = useStore()
  const [reply, setReply] = useState<Message | null>(null)
  const [begin, setBegin] = useState(() => beginning(s, channel)), { from, until } = begin
  const [limit, setLimit] = useState(begin.limit), [over, setOver] = useState(false)
  const [number, setNumber] = useState(''), [told, setTold] = useState(false), [editing, setEditing] = useState(''), [pins, setPins] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  // The chat stays at its end while it grows, or on the first message that nobody read yet, until the reader moves.
  const hold = useRef(jumpTo ? null : begin.first), stick = useRef(!hold.current), top = useRef(0), [far, setFar] = useState(false), settle = useRef(() => {})
  const free = (): void => { hold.current = null }, toEnd = (): void => { free(); stick.current = true }
  const both = s.kind === 'team' && !s.channels[channel].agents && has(s, 'backstage'), chatter = both ? s.messages.filter((m) => m.channel === channel && m.side && !m.deleted) : []
  const [open, setOpen] = useState(false), side = both && open
  const all = side ? chatter : s.messages.filter((m) => m.channel === channel && !m.side && !m.deleted)
  const last = all.at(-1)
  // What an agent has forgotten is folded away. Never under the eyes of somebody who is reading it.
  const [fold, setFold] = useState(() => tidied(s, all, begin.first)), [whole, setWhole] = useState(false), kept = side || whole ? 0 : fold
  useLayoutEffect(() => { if (stick.current && !side) setFold(tidied(s, all, null)) }, [last?.id, s.settings.tidy])
  const shown = all.slice(Math.max(kept, all.length - limit))
  // Who answered what. Only people count: agents answer each other all the time.
  const replies = new Map<string, Message[]>()
  for (const m of all) if (m.replyTo && !s.harnesses[m.author]) { const list = replies.get(m.replyTo); if (list) list.push(m); else replies.set(m.replyTo, [m]) }
  const count = unread(s, channel), lists = useRef(nav)
  useEffect(() => {
    const read = (back: boolean): void => {
      if (!present() || !chatInSight() || !unread(s, channel)) return
      // Whoever was away, or on the lists of a phone, starts from what they missed.
      if (back && stick.current && !side) { const b = beginning(s, channel); if (b.first) { hold.current = b.first; stick.current = false; setLimit((n) => Math.max(n, b.limit)); setBegin(b) } }
      markRead(s, channel, true)
    }, back = (): void => read(true)
    read(lists.current && !nav); lists.current = nav; window.addEventListener('focus', back); document.addEventListener('visibilitychange', back)
    return () => { window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back) }
  }, [s, channel, count, nav])
  useLayoutEffect(() => {
    const el = list.current!
    settle.current = () => { const at = hold.current && document.getElementById('m-' + hold.current)?.parentElement; if (at) el.scrollTop += at.getBoundingClientRect().top - el.getBoundingClientRect().top - 10; else if (stick.current) el.scrollTop = el.scrollHeight }
    settle.current()
    const o = new ResizeObserver(() => settle.current()); o.observe(el.firstElementChild!); o.observe(el)
    return () => o.disconnect()
  }, [])
  useLayoutEffect(() => settle.current(), [begin])
  // What you just wrote is always in sight.
  const lastOne = useRef(last?.id)
  useLayoutEffect(() => { if (last && last.id !== lastOne.current && isMine(last.author)) { toEnd(); settle.current() } lastOne.current = last?.id }, [last?.id])
  const jump = (id: string): void => {
    free()
    const i = all.findIndex((m) => m.id === id)
    if (i < kept) setWhole(true)
    if (i < all.length - limit) setLimit(all.length - i + 20)
    stick.current = false
    setTimeout(() => { const el = document.getElementById('m-' + id); el?.scrollIntoView({ block: 'center' }); el?.classList.add('flash'); setTimeout(() => el?.classList.remove('flash'), 1200) }, 30)
  }
  useEffect(() => { const to = jumpTo ? s.index.get(jumpTo) : undefined; if (!to || to.channel !== channel || to.deleted) return; if (to.side !== side) setOpen(to.side); else { store.jumpTo = null; jump(to.id) } }, [jumpTo, side])
  const typing = (store.typing[channel] ?? []).filter((x) => Date.now() - x.at < 6000 && !isMine(x.user)).map((x) => x.user)
  // A job is shown where it goes on. What agents do among themselves is a line in the chat, and the whole story on their side.
  const working = Object.values(s.harnesses).flatMap((h) => { const l = h.active ? liveOf(h.id) : null; return l?.state === 'working' ? [{ h, l }] : [] })
  // Whoever owes an answer here is still at it, also while it talks with its colleagues.
  const owing = side ? [] : Object.values(s.harnesses).filter((h) => h.active && liveOf(h.id)?.owes && cooks(liveOf(h.id), channel))
  const busy = [...working.filter(({ h, l }) => (side ? l.side === channel : !l.side && inChannel(s, h, channel) && (!l.channel || l.channel === channel))).map((x) => x.h).filter((h) => !owing.includes(h)), ...owing]
  const away = side || s.channels[channel].agents ? [] : working.filter((x) => !owing.includes(x.h)).flatMap(({ h, l }) => { const at = l.side ?? (l.channel && s.channels[l.channel]?.agents ? l.channel : null); return at && (at === channel || (l.side ? l.channel === channel : inChannel(s, h, channel))) ? [{ h, at }] : [] })
  const backstage = [...new Set(away.map((x) => x.at))], visit = (room: string): (() => void) | undefined => {
    if (room === channel) return () => { toEnd(); setLimit(150); setReply(null); setOpen(true) }
    const m = s.messages.findLast((x) => x.channel === room && !x.deleted && (x.side || s.channels[room].agents))
    return m && levelOf(s, room) !== 'none' ? () => goTo(s.id, m) : undefined
  }
  // Asked and never answered, because it is closed or does not listen. Only the latest question counts, and one for nobody in particular is fine when anybody took it.
  const asks = side ? [] : all.slice(-300).filter((m) => !s.harnesses[m.author] && Date.now() - m.ts < 7 * 86_400_000), out = (h: Harness, m: Message): boolean => ['offline', 'idle'].includes(moodOf(h.id).state) && !all.some((x) => x.seq > m.seq && x.author === h.id)
  const named = asks.findLast((m) => calledBy(s, m).direct.length), loose = asks.findLast((m) => calledBy(s, m).others.length), direct = named ? calledBy(s, named).direct : [], others = loose ? calledBy(s, loose).others : []
  const asleep = [...(named ? direct.filter((h) => out(h, named)).map((h) => ({ h, m: named })) : []), ...(loose && others.every((h) => out(h, loose)) ? others.filter((h) => !direct.includes(h)).map((h) => ({ h, m: loose })) : [])]
  const news = from > 0 ? all.filter((m) => m.seq > from && m.seq <= until && isNews(m)) : [], pinned = s.pins.map((id) => s.index.get(id)!).filter((m) => m && m.channel === channel && !m.deleted).reverse()
  const decisions = all.filter((m) => needsMe(s, m))
  // What arrived while the reader was further up.
  const end = useRef(s.seq); if (!far) end.current = s.seq
  const late = far ? all.filter((m) => m.seq > end.current && !isMine(m.author)).length : 0
  const c = s.channels[channel], home = c.agents ? roomOf(s, null) : undefined
  const there = aroundOf(peerOf(s))
  const writes = !side && !c.agents && levelOf(s, channel) === 'write', drag = (e: DragEvent): void => { if (carries(e)) { e.preventDefault(); setOver(true) } }
  const live = pref('live', window.innerWidth > 1180), crew = agentsOf(s).filter((h) => inChannel(s, h, channel))
  const rows = useMemo(() => shown.map((m, i) => {
    const p = shown[i - 1]
    const day = !p || new Date(p.ts).toDateString() !== new Date(m.ts).toDateString()
    const fresh = from > 0 && m.id === begin.first
    return { m, day, fresh, first: day || fresh || p.author !== m.author || !!m.with.length || !!p.with.length || m.ts - p.ts > 5 * 60_000 || !!m.replyTo }
  }), [shown.length, shown[0]?.id, last?.id, begin])
  return (
    <div className="with-panel">
      <div className="chat" {...(writes ? { onDragEnter: drag, onDragOver: drag, onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) }, onDrop: (e: DragEvent) => { if (!carries(e)) return; e.preventDefault(); setOver(false); window.dispatchEvent(new CustomEvent('dropped', { detail: { channel, files: [...e.dataTransfer.files] } })) } } : {})}>
        {over && writes && <div className="drop-here" aria-hidden><FileUp size={34} /><b>{t('Drop it here')}</b></div>}
        <header className="top"><h1>{s.kind === 'dm' ? <>{spaceName(s)}{there.state !== 'offline' && <small className={`there ${there.state}`}><i />{there.label}</small>}</> : <button className="room" title={t('Channel settings')} onClick={() => show({ room: { space: s.id, id: channel } })}>{c.agents ? <Bot size={17} className="hash" /> : c.access ? <Lock size={15} className="hash" /> : <span className="hash">#</span>}{c.name}</button>}</h1>{both && (side || backstage.includes(channel) || chatter.length > 0 || agentsOf(s).some((h) => worksIn(s, h, channel))) && <div className={`sides ${backstage.includes(channel) ? 'lively' : ''}`}><Choice label={t('Which side')} value={side ? 'agents' : 'chat'} options={[['chat', t('Chat')], ['agents', t('Agents')]]} onChange={(v) => { toEnd(); setLimit(150); setReply(null); setOpen(v === 'agents') }} /></div>}{c.topic && <p>{c.topic}</p>}<span className="grow" />
          {decisions.length > 0 && <button className="pill" onClick={() => jump(decisions[0].id)}><Dot state="pending" />{plural(decisions.length, '{n} needs you', '{n} need you')}</button>}
          {pinned.length > 0 && <div className="pins"><button className="icon wide" title={t('Pinned')} aria-label={t('Pinned')} aria-expanded={pins} onClick={() => setPins(!pins)}><Pin size={16} />{pinned.length}</button>
            {pins && <div className="menu" onMouseLeave={() => setPins(false)}>{pinned.map((m) => <button key={m.id} onClick={() => { setPins(false); jump(m.id) }}><Avatar s={s} id={m.author} size={26} /><span><b>{nameIn(s, m.author)}</b><small>{m.poll?.question ?? (gist(m.text) || m.files[0]?.name)}</small></span></button>)}</div>}</div>}
          {s.kind === 'dm' && <button className="icon" title={t('Show who read a message')} aria-label={t('Show who read a message')} aria-pressed={!!s.settings.receipts} onClick={() => setTold(true)}>{s.settings.receipts ? <CheckCheck size={17} className="told" /> : <Check size={17} />}</button>}
          {s.kind === 'dm' && <button className="icon" title={t('Is it really {name}?', { name: spaceName(s) })} aria-label={t('Verify this person')} onClick={() => void act(call<string>('safetyNumber', peerOf(s))).then((n) => { if (n) setNumber(n) })}><ShieldCheck size={17} /></button>}
          {s.kind === 'team' && !live && !store.dock && <button className="icon" title={t('Show the agents')} aria-label={t('Show the live panel')} onClick={() => setPref('live', true)}><PanelRight size={17} /></button>}</header>
        <div className="list" ref={list} onWheel={free} onTouchMove={free} onPointerDown={free} onKeyDown={free} onScroll={(e) => {
          // New content also fires scroll events: only moving up means that the reader left the bottom.
          const el = e.currentTarget
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 60) stick.current = true; else if (el.scrollTop < top.current) stick.current = false
          top.current = el.scrollTop; setFar(el.scrollHeight - el.scrollTop - el.clientHeight > 320)
        }}>
          <div className={`inner ${all.length ? '' : 'blank'}`}>
            {kept > 0 && kept >= all.length - limit ? <button className="folded-away" onClick={() => { free(); stick.current = false; setWhole(true) }}><Archive size={15} /><span><b>{plural(kept, '{n} older message', '{n} older messages')}</b><small>{t('An agent summed up its chat to make room, so this got tidied up too. Press to read it.')}</small></span></button> : all.length - limit > 0 && <button className="link more" onClick={() => setLimit(limit + 200)}>{t('Older messages')}</button>}
            {!all.length && side ? <Empty art={<Crew kinds={crew.length ? [...new Set(crew.map((h) => h.config.kind))] : undefined} />} title={t('Nothing between agents yet')}><p>{t('When an agent needs the ones who work in #{name}, it writes to them here. Your chat stays clean.', { name: c.name })}</p></Empty> : !all.length && (s.kind === 'dm' ? <Empty art={<Scene name="sky" />} title={t('You and {name}, finally', { name: spaceName(s) })}><p>{t('Say something nice. Only the two of you can read what\'s in here.')}</p></Empty>
              : c.agents ? <Empty art={<Crew kinds={crew.length ? [...new Set(crew.map((h) => h.config.kind))] : undefined} />} title={t('No gossip yet')}><p>{crew.length > 1 ? t('When your agents need each other they talk in here, so your chats stay tidy. Drop by and read whenever you like.') : t('It takes two agents to gossip. Plug in another one and they can help each other out in here.')}</p>{crew.length < 2 && <button className="button primary big" onClick={() => show({ connect: { space: s.id } })}><Plug size={16} />{t('Plug in an agent')}</button>}</Empty>
              : crew.length ? <Empty art={<Crew kinds={[...new Set(crew.map((h) => h.config.kind))]} />} title={t('#{name} is all yours', { name: c.name })}><p>{t('Pick an idea, or type @{name} and ask for anything.', { name: crew[0].config.name })}</p><div className="ideas">{IDEAS.map(([icon, title, text]) => <button key={title} onClick={() => prefill(channel, `@${(crew.find((h) => mayInstruct(s, h, store.me!.id, channel)) ?? crew[0]).config.name} ${t(text)}`)}><i>{icon}</i>{t(title)}</button>)}</div></Empty>
                : <Empty art={<Crew />} title={quests ? t('Welcome to your Hangar') : t('#{name} is all yours', { name: c.name })}><p>{quests ? t('This is your spot. Work solo with your agents, or bring people in whenever you like.') : t('Write the first message, or plug in an agent to keep you company.')}</p><button className="button primary big" onClick={() => show({ connect: { space: s.id } })}><Plug size={16} />{t('Plug in an agent')}</button></Empty>)}
            {!all.length && !c.agents && !side && quests}
            {rows.map(({ m, day, fresh, first }) => <div key={m.id}>
              {day && <div className="day"><span>{new Date(m.ts).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>}
              {fresh && <div className="day new"><span>{t('New')}</span></div>}{fresh && news.length > 4 && <Recap s={s} news={news} onJump={jump} />}
              <Bubble s={s} m={m} first={first} replies={replies.get(m.id)} editing={editing === m.id} onEdit={(on) => setEditing(on ? m.id : '')} onReply={() => setReply(m)} onJump={jump} /></div>)}
            {busy.map((h) => <AtWork key={h.id} s={s} h={h} channel={channel} side={side} />)}
            {!side && <Sleepers s={s} list={asleep} />}
            {backstage.map((room) => <Backstage key={room} s={s} crew={away.filter((x) => x.at === room).map((x) => x.h)} room={room} onGo={visit(room)} />)}
            {!side && typing.length > 0 && <Typing s={s} who={typing} />}
          </div>
        </div>
        <div className="bottom">
          {far && <button className="to-end" title={t('Go to the last message')} aria-label={t('Go to the last message')} onClick={() => { toEnd(); list.current!.scrollTo({ top: list.current!.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }}><ArrowDown size={18} />{late > 0 && <em>{late > 99 ? '99+' : late}</em>}</button>}
          {side ? <div className="agents-only"><Bot size={18} /><p><b>{t('This side is for the agents')}</b>{t('They write to the ones who work in #{name}. You can read everything.', { name: c.name })}</p><button className="button small" onClick={() => { toEnd(); setOpen(false) }}>{t('Back to the chat')}</button></div>
          : c.agents ? <div className="agents-only"><Bot size={18} /><p><b>{t('This one is for the agents')}</b>{t('You can read everything. When they need you, they ask in a channel with people.')}</p>{home && <button className="button small" onClick={() => go({ at: 'space', space: s.id, tab: 'chat', channel: home })}>{t('Go to #{name}', { name: s.channels[home].name })}</button>}</div>
          : levelOf(s, channel) !== 'write' ? <div className="agents-only"><Eye size={18} /><p><b>{t('You\'re here to read')}</b>{t('Only some people write in this channel. An admin can let you in.')}</p></div>
          : <Composer key={channel} s={s} channel={channel} reply={reply} setReply={setReply} onEditLast={() => { const m = all.findLast((x) => isMine(x.author) && !x.poll && !gifIn(x.text)); if (m) { setEditing(m.id); document.getElementById('m-' + m.id)?.scrollIntoView({ block: 'nearest' }) } }} />}
        </div>
      </div>
      {told && <Dialog title={spaceName(s)} onClose={() => setTold(false)}><Receipts value={s.settings} onChange={(settings) => void publish(s.id, { type: 'space.update', settings })} /><p className="muted">{t('Each of you can turn it on or off, and it changes for both.')}</p></Dialog>}
      {number && <Dialog title={t('Is it really {name}?', { name: spaceName(s) })} onClose={() => setNumber('')}><p>{t('Read this number to {name} on a call or in person. Same on both screens? Then nobody is listening in.', { name: spaceName(s) })}</p><p className="number">{number}</p></Dialog>}
    </div>
  )
}
