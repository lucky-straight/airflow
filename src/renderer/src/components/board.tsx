// The board shows how the work is going. Agents write it, people read it.
import { useState, type ReactNode } from 'react'
import { Check, ChevronDown, MessageCircle } from 'lucide-react'
import { COLUMNS, type Column } from '../../../shared/events.ts'
import { can, mayInstruct, progress, type SpaceState, type Task } from '../../../shared/reducer.ts'
import { plural, t } from '../../../shared/i18n.ts'
import { ago, call, channelsOf, each, liveOf, nameIn, openChannel, pref, prefill, roomOf, setPref, store } from '../store.ts'
import { Avatar, Dialog, Empty, matches, Pick, PickBar, PickButton, SearchBox, Select, Sure, usePicks } from './ui.tsx'
import { Scene } from './art.tsx'

const TITLE: Record<Column, string> = { backlog: 'Someday', todo: 'Up next', doing: 'Cooking', review: 'Take a look', done: 'Done' }
const OLD = 14 * 86_400_000
function dueText(due: string): string {
  const days = Math.ceil((new Date(due + 'T23:59:59').getTime() - Date.now()) / 86_400_000)
  return days < 0 ? plural(-days, '{n} day late', '{n} days late') : days <= 1 ? t('due today') : t('{n} days left', { n: days })
}
const isOn = (x: Task): boolean => x.column === 'doing' || x.column === 'review'
/** How many are done out of all of them, and how many somebody is on. The two together explain the percentage. */
const tally = (list: Task[]): string => { const on = list.filter(isOn).length; return t('{done} of {all} done', { done: list.filter((x) => x.column === 'done').length, all: list.length }) + (on ? `, ${t('{n} under way', { n: on })}` : '') }
/** What is done, and in a lighter colour how far the others got. */
const Bar = ({ tasks }: { tasks: Task[] }): ReactNode => { const done = tasks.length ? (tasks.filter((x) => x.column === 'done').length / tasks.length) * 100 : 0; return <i className="two-tone" title={t('Light green is how far the open cards got')}><b style={{ width: `${done}%` }} /><b style={{ width: `${Math.max(0, progress(tasks) - done)}%` }} /></i> }
export function Board({ s }: { s: SpaceState }): ReactNode {
  const [room, setRoom] = useState(''), [goal, setGoal] = useState(''), [who, setWho] = useState(''), [open, setOpen] = useState<string | null>(null), [q, setQ] = useState(''), p = usePicks(), may = can(s, store.me!.id, 'manageTasks')
  // Nobody is left to move the cards of an agent that is gone, and finished work makes room after a while.
  const alive = Object.values(s.tasks).filter((x) => !(x.assignee && s.harnesses[x.assignee]?.active === false && x.column !== 'done')), everything = alive.filter((x) => !(x.column === 'done' && Date.now() - x.updatedAt > OLD))
  const tasks = everything.filter((x) => (!room || x.channel === room) && (!goal || x.milestone === goal) && (!who || x.assignee === who) && matches(q, x.title, x.notes, x.assignee && nameIn(s, x.assignee), x.milestone && s.milestones[x.milestone]?.title))
  // A goal counts all of its cards, also those that were finished long ago.
  const goals = Object.values(s.milestones).map((g) => ({ g, own: alive.filter((x) => x.milestone === g.id) })).filter((x) => x.own.length).map((x) => ({ ...x, over: x.own.every((y) => y.column === 'done') })), people = [...new Set(everything.flatMap((x) => x.assignee ?? []))], task = open ? s.tasks[open] : undefined
  // Finished goals make room for the others. A new card in one of them brings it back by itself.
  const past = goals.filter((x) => x.over), older = pref('goals-done', false)
  const tile = ({ g, own, over }: (typeof goals)[0]): ReactNode => <button key={g.id} aria-pressed={goal === g.id} className={goal === g.id ? 'on' : ''} title={g.title} onClick={() => setGoal(goal === g.id ? '' : g.id)}><b>{g.title}</b><em>{progress(own)}%</em><Bar tasks={own} /><small>{over ? t('All done, nice') : tally(own)}{g.due && !over && `, ${dueText(g.due)}`}</small></button>
  return (
    <div className="page board">
      <header className="top"><h1>{t('Board')}</h1><p>{t('Your agents keep it up to date on their own')}</p>{everything.length > 0 && <SearchBox value={q} onChange={setQ} label={t('Find a card')} />}<span className="grow" />
        {people.length > 1 && <div className="who-filter" role="radiogroup" aria-label={t('Who')}>{people.map((x) => <button key={x} role="radio" aria-checked={who === x} title={nameIn(s, x)} onClick={() => setWho(who === x ? '' : x)}><Avatar s={s} id={x} size={26} /></button>)}</div>}
        {everything.length > 0 && <Select label={t('Channel')} value={room} options={[{ value: '', label: t('All channels') }, ...channelsOf(s).map((c) => ({ value: c.id, label: '#' + c.name }))]} onChange={setRoom} />}{may && everything.length > 0 && <PickButton p={p} />}</header>
      {goals.length > 0 ? <>
        <div className="goals">{goals.filter((x) => !x.over).map(tile)}{past.length > 0 && <button className="past" aria-expanded={older} onClick={() => { setPref('goals-done', !older); if (older && past.some((x) => x.g.id === goal)) setGoal('') }}><Check size={14} strokeWidth={3} />{t('{n} finished', { n: past.length })}<ChevronDown size={14} /></button>}</div>
        {older && past.length > 0 && <div className="goals done">{past.map(tile)}</div>}
      </> : everything.length > 0 && <div className="goals"><div><b>{t('All the cards')}</b><em>{progress(tasks)}%</em><Bar tasks={tasks} /><small>{tally(tasks)}</small></div></div>}
      {everything.length > 0 && <div className="columns">{COLUMNS.map((c) => {
        const list = tasks.filter((x) => x.column === c).sort((a, b) => b.updatedAt - a.updatedAt)
        return (
          <section key={c} className={c}><h2><i />{t(TITLE[c])}<em>{list.length}</em></h2>
            <div>{list.map((x) => {
              const live = x.column === 'doing' && !!x.assignee && liveOf(x.assignee)?.state === 'working'
              return <Pick key={x.id} p={p} id={x.id} name={x.title}><button className={`card ${live ? 'live' : ''}`} onClick={() => setOpen(x.id)}>
                <b>{x.title}</b>{x.notes && <p>{x.notes}</p>}
                {x.column !== 'done' && x.progress > 0 && <div className="prog"><i><b style={{ width: `${x.progress}%` }} /></i><em>{x.progress}%</em></div>}
                <footer>{x.assignee && <span className="on-it" title={nameIn(s, x.assignee)}><Avatar s={s} id={x.assignee} size={20} />{!x.milestone && nameIn(s, x.assignee)}</span>}<span className="grow" />{x.milestone && <span className="tag">{s.milestones[x.milestone]?.title}</span>}<time>{ago(x.updatedAt)}</time></footer></button></Pick>
            })}{!list.length && <p className="drop">{t('Nothing here')}</p>}</div></section>)
      })}</div>}
      {!everything.length && <Empty art={<Scene name="board" width={270} />} title={t('A clean board. Enjoy it while it lasts')}><p>{t('Give an agent something big to do: it splits the work into cards and moves them as it goes. You just watch.')}</p></Empty>}
      <PickBar p={p} all={tasks.map((x) => x.id)} remove={(ids) => each(ids, (id) => call('publish', s.id, { type: 'task.delete', task: id }))} />
      {task && <Card s={s} x={task} onClose={() => setOpen(null)} />}
    </div>
  )
}
function Card({ s, x, onClose }: { s: SpaceState; x: Task; onClose: () => void }): ReactNode {
  const h = x.assignee ? s.harnesses[x.assignee] : undefined, room = roomOf(s, x.channel && !s.channels[x.channel]?.agents ? x.channel : null)
  const ask = h?.active && room && mayInstruct(s, h, store.me!.id, room)
  return (
    <Dialog title={x.title} onClose={onClose} foot={(ask || can(s, store.me!.id, 'manageTasks')) && <>{can(s, store.me!.id, 'manageTasks') && <Sure ask={t('Throw it away')} yes={t('Yes, throw it away')} run={() => call('publish', s.id, { type: 'task.delete', task: x.id }).then(onClose)} />}<span className="grow" />{ask && <button className="button primary" onClick={() => { onClose(); openChannel(s.id, room); prefill(room, t('@{name} about "{title}": ', { name: h.config.name, title: x.title })) }}><MessageCircle size={15} />{t('Ask about it')}</button>}</>}>
      <div className="prog big"><i><b style={{ width: `${x.column === 'done' ? 100 : x.progress}%` }} /></i><em>{x.column === 'done' ? 100 : x.progress}%</em></div>
      <dl><dt>{t('Where is it?')}</dt><dd>{t(TITLE[x.column])}</dd>{x.assignee && <><dt>{t('Who\'s on it?')}</dt><dd><Avatar s={s} id={x.assignee} size={22} />{nameIn(s, x.assignee)}</dd></>}{x.milestone && <><dt>{t('Goal')}</dt><dd>{s.milestones[x.milestone]?.title}</dd></>}{x.channel && <><dt>{t('Channel')}</dt><dd>#{s.channels[x.channel]?.name}</dd></>}<dt>{t('Last change')}</dt><dd>{ago(x.updatedAt)}, {nameIn(s, x.updatedBy)}</dd></dl>
      {x.notes && <p className="notes">{x.notes}</p>}
    </Dialog>
  )
}
