// Everything that waits for you, from every Space and every chat, in one list.
import { useEffect, useState, type ReactNode } from 'react'
import { AlarmClockOff, CheckCheck, Download, Unplug, X } from 'lucide-react'
import { gist } from '../../../shared/gif.ts'
import type { Message, SpaceState } from '../../../shared/reducer.ts'
import { t } from '../../../shared/i18n.ts'
import { ago, type Conversation, go, jumpTo, markRead, nameIn, openChannel, peerOf, show, spaceName } from '../store.ts'
import { clearNews, glance, isFresh, look, notices, putAside, type Notice } from '../notices.ts'
import { Scene } from './art.tsx'
import { More, tell } from './library.tsx'
import { Around, Avatar, Dialog, Dot, Empty, Logo, Select, TeamMark } from './ui.tsx'

const PAGE = 40, LONG = 700
const many = (n: number): string => (n > 99 ? '99+' : String(n))
const wordsOf = (m: Message): string => (m.poll ? m.poll.question : gist(m.text, 20_000) || m.files.map((f) => f.name).join(', ') || t('Sent a file'))
const place = (s: SpaceState, channel?: string): string => (s.kind === 'dm' ? '' : channel ? `#${s.channels[channel]?.name ?? ''}, ${s.name}` : s.name)

/** One thing that waits. All of its words are here: only a very long message starts folded, and opens in place. */
function Line({ x, strong, onGo }: { x: Notice; strong: boolean; onGo: () => void }): ReactNode {
  const [whole, setWhole] = useState(false), [open, setOpen] = useState(false)
  const leave = (run: () => void) => (): void => { onGo(); run() }
  const last = 'list' in x ? x.list.at(-1)! : null, before = 'list' in x ? x.list.slice(0, -1) : []
  const said = x.sort === 'news' ? tell(x.space, x.event) : null, about = said?.message ? x.sort === 'news' && x.space.index.get(said.message) : null
  const text = last ? wordsOf(last) : said ? said.more ?? '' : x.sort === 'wake' ? { closed: t('It opened and closed again. Press to see why.'), quiet: t('It opened but it does not come in. Maybe its terminal is asking something.'), trust: t('It asks if you trust its folder, and waits for your answer.') }[x.how] : x.sort === 'update' ? t('A new version is ready to download.') : x.sort === 'door' ? `${t(x.problem)} ${t('Pick another port in Settings.')}` : ''
  const run = leave(() => {
    if (last && 'space' in x) jumpTo(x.space.id, last)
    else if (x.sort === 'news') { putAside(x); if (about) jumpTo(x.space.id, about); else if (x.event.body.type === 'channel.create') openChannel(x.space.id, x.event.id); else if (x.event.body.type.startsWith('task.')) go({ at: 'space', space: x.space.id, tab: 'board', channel: null }); else openChannel(x.space.id, null) }
    else if (x.sort === 'wake') show({ waker: x.agent })
    else if (x.sort === 'door') show({ settings: 'wires' })
  })
  return (
    <article className={strong ? 'strong' : ''}>
      <button className="conv" onClick={run}>
        {'space' in x ? ((id) => (x.space.kind === 'dm' ? <Around id={peerOf(x.space)}><Avatar s={x.space} id={id} size={40} /></Around> : <Avatar s={x.space} id={id} size={40} />))(last?.author ?? (x.sort === 'news' ? x.event.author : '')) : x.sort === 'wake' ? <Logo kind={x.kind} size={40} /> : <span className="sign">{x.sort === 'update' ? <Download size={19} /> : <Unplug size={19} />}</span>}
        <span className="txt"><b>{'space' in x ? <>{nameIn(x.space, last?.author ?? (x.sort === 'news' ? x.event.author : ''))}{said && ` ${said.text}`} <span>{place(x.space, last?.channel)}</span></> : x.sort === 'wake' ? x.how === 'trust' ? t('{name} needs a look', { name: x.name }) : t('{name} did not wake up', { name: x.name }) : x.sort === 'update' ? `Airflow ${x.version}` : t('Your agents can\'t reach Airflow.')}</b>
          {text && <small>{whole || text.length <= LONG ? text : text.slice(0, LONG) + '…'}</small>}</span>
        <span className="end">{x.ts > 0 && <time>{ago(x.ts)}</time>}{x.sort === 'ask' ? <Dot state="pending" /> : before.length ? <em>{many(before.length + 1)}</em> : x.sort === 'wake' ? <AlarmClockOff size={15} /> : null}</span></button>
      <button className="icon small" title={t('Hide this')} aria-label={t('Hide this')} onClick={() => putAside(x)}><X size={14} /></button>
      {(before.length > 0 || text.length > LONG) && <div className="row">{text.length > LONG && <button className="link" onClick={() => setWhole(!whole)}>{whole ? t('Less') : t('Read it all')}</button>}{before.length > 0 && <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Less') : t('Show all {n}', { n: before.length + 1 })}</button>}</div>}
      {open && 'space' in x && <ul>{before.toReversed().slice(0, 100).map((m) => <li key={m.id}><button onClick={leave(() => jumpTo(x.space.id, m))}><span>{wordsOf(m)}</span><time>{ago(m.ts)}</time></button></li>)}</ul>}
    </article>
  )
}
export function Bell({ list }: { list: Conversation[] }): ReactNode {
  const { mine, rooms } = notices(list), [was] = useState(glance), [limit, setLimit] = useState(PAGE), [only, setOnly] = useState(''), close = (): void => show({ bell: false })
  // Looking at the list is enough to quiet the bell. What was not read stays in it.
  useEffect(() => look(list), [mine[0]?.key, mine.length])
  const spaces = [...new Map(mine.flatMap((x) => ('space' in x ? [[x.space.id, x.space] as const] : []))).values()], shown = mine.filter((x) => !only || ('space' in x && x.space.id === only))
  return (
    <Dialog size="free" title={t('Notifications')} onClose={close} foot={mine.length + rooms.length > 0 && <><span className="grow" /><button className="button" onClick={() => { for (const c of list) if (c.unread) markRead(c.space, c.channel); clearNews() }}><CheckCheck size={15} />{t('Mark all as read')}</button></>}>
      <div className="bell">
        {(only || (spaces.length > 1 && mine.length > 12)) && <Select label={t('Where')} value={only} options={[{ value: '', label: t('Everywhere') }, ...spaces.map((s) => ({ value: s.id, label: spaceName(s) }))]} onChange={(v) => { setOnly(v); setLimit(PAGE) }} />}
        {shown.slice(0, limit).map((x) => <Line key={x.key} x={x} strong={isFresh(x, was.marks, was.at)} onGo={close} />)}
        {shown.length > limit && <More key={limit} run={() => setLimit(limit + PAGE)} />}
        {!only && shown.length <= limit && rooms.length > 0 && <h2 className="cap">{t('New in your channels')}</h2>}
        {!only && shown.length <= limit && rooms.map(({ space: s, channel, n, ts }) => <button key={channel} className="conv" onClick={() => { close(); openChannel(s.id, channel) }}><TeamMark name={s.name} id={s.id} avatar={s.avatar} size={40} /><span className="txt"><b>#{s.channels[channel].name}</b><small>{spaceName(s)}</small></span><span className="end"><time>{ago(ts)}</time><em>{many(n)}</em></span></button>)}
        {!shown.length && (only || !rooms.length) && <Empty small art={<Scene name="mail" width={170} />} title={t('All caught up')}><p>{t('Mentions, answers, decisions and new messages wait for you here until you read them.')}</p></Empty>}
      </div>
    </Dialog>
  )
}
