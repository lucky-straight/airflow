// Small cards for what happens somewhere else while you are looking at one channel.
import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { gist } from '../../../shared/gif.ts'
import { t } from '../../../shared/i18n.ts'
import { changed, jumpTo, nameIn, store, useStore } from '../store.ts'
import { Avatar } from './ui.tsx'

const STAY = 7000
export const dropCard = (id: string): void => { store.cards = store.cards.filter((c) => c.message !== id) }
export function Cards(): ReactNode {
  const { cards, spaces } = useStore()
  return <div className="cards" role="status" aria-live="polite">{cards.map((c) => {
    const s = spaces.get(c.space), m = s?.index.get(c.message)
    return s && m && !m.deleted ? <Card key={c.message} id={c.message}><button className="go" onClick={() => { dropCard(m.id); jumpTo(s.id, m) }}><Avatar s={s} id={m.author} size={38} /><span><b>{nameIn(s, m.author)} <em>{s.kind === 'dm' ? '' : `#${s.channels[m.channel].name}, ${s.name}`}</em></b><small>{m.poll ? m.poll.question : gist(m.text) || m.files[0]?.name || t('Sent a file')}</small></span></button></Card> : null
  })}</div>
}
function Card({ id, children }: { id: string; children: ReactNode }): ReactNode {
  const tick = changed
  useEffect(() => { const i = setTimeout(() => { dropCard(id); tick() }, STAY); return () => clearTimeout(i) }, [])
  return <article>{children}<button className="icon small" aria-label={t('Hide this')} title={t('Hide this')} onClick={() => { dropCard(id); tick() }}><X size={14} /></button></article>
}
