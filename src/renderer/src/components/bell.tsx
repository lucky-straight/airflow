// Everything that waits for you, from every Space and every chat, in one list.
import { useEffect, useState, type ReactNode } from 'react'
import { CheckCheck } from 'lucide-react'
import { gist } from '../../../shared/gif.ts'
import { t } from '../../../shared/i18n.ts'
import { ago, type Conversation, jumpTo, markRead, nameIn, notices, openChannel, peerOf, prefText, setPrefText, show, spaceName } from '../store.ts'
import { Scene } from './art.tsx'
import { Around, Avatar, Dialog, Dot, Empty, TeamMark } from './ui.tsx'

/** The notices that were on screen the last time somebody opened the list. By id, because one written while this device was off can arrive late. */
const seen = (): Set<string> => new Set(prefText('bell-seen', '').split(' '))
/** How many of them nobody has looked at yet. */
export const ringing = (list: Conversation[]): number => { const old = seen(); return notices(list).mine.filter((x) => !old.has(x.last.id)).length }
const many = (n: number): string => (n > 99 ? '99+' : String(n))
export function Bell({ list }: { list: Conversation[] }): ReactNode {
  const { mine, rooms } = notices(list), ids = mine.map((x) => x.last.id).join(' '), [old] = useState(seen), close = (): void => show({ bell: false })
  // Looking at the list is enough to quiet the bell. What was not read stays in it.
  useEffect(() => setPrefText('bell-seen', ids), [ids])
  const waiting = list.filter((c) => c.unread > 0)
  return (
    <Dialog title={t('Notifications')} onClose={close} foot={waiting.length > 0 && <><span className="grow" /><button className="button" onClick={() => { for (const c of waiting) markRead(c.space, c.channel) }}><CheckCheck size={15} />{t('Mark all as read')}</button></>}>
      <div className="bell">
        {mine.map(({ space: s, last: m, n, decision }) => <button key={m.id} className={`conv ${old.has(m.id) ? '' : 'strong'}`} onClick={() => { close(); jumpTo(s.id, m) }}>
          {s.kind === 'dm' ? <Around id={peerOf(s)}><Avatar s={s} id={m.author} size={40} /></Around> : <Avatar s={s} id={m.author} size={40} />}
          <span className="txt"><b>{nameIn(s, m.author)} <span>{s.kind === 'dm' ? '' : `#${s.channels[m.channel].name}, ${s.name}`}</span></b><small>{m.poll ? m.poll.question : gist(m.text) || m.files[0]?.name || t('Sent a file')}</small></span>
          <span className="end"><time>{ago(m.ts)}</time>{decision ? <Dot state="pending" /> : <em>{many(n)}</em>}</span></button>)}
        {rooms.length > 0 && <h2 className="cap">{t('New in your channels')}</h2>}
        {rooms.map(({ space: s, channel, n, ts }) => <button key={channel} className="conv" onClick={() => { close(); openChannel(s.id, channel) }}><TeamMark name={s.name} id={s.id} avatar={s.avatar} size={40} /><span className="txt"><b>#{s.channels[channel].name}</b><small>{spaceName(s)}</small></span><span className="end"><time>{ago(ts)}</time><em>{many(n)}</em></span></button>)}
        {!mine.length && !rooms.length && <Empty small art={<Scene name="mail" width={170} />} title={t('All caught up')}><p>{t('Mentions, answers, decisions and new messages wait for you here until you read them.')}</p></Empty>}
      </div>
    </Dialog>
  )
}
