// What the agents of a team are told about each other. The list of the parts, one line for each channel, is the same for all of them.
import { t } from './i18n.ts'

export interface Role { id: string; name: string; text: string }
/** A line of the list. In a large team every part gets a few words, because an agent keeps its role in mind only while it is short. */
export function partOf(channel: string, topic: string, names: string[], many = false): string {
  const x = topic.trim().replace(/\s+/g, ' '), most = many ? 60 : 300
  return `- #${channel}${x ? ': ' + (x.length > most ? x.slice(0, most - 1) + '…' : x) : ''}${names.length ? ` (${names.map((n) => '@' + n).join(', ')})` : ''}`
}
export const partsIn = (text: string): string[] => text.split('\n').filter((l) => l.startsWith('- #'))
export const chiefText = (project: string, channel: string): string => t('You coordinate the work on {project}. People write to you in #{channel}. Split what they ask into parts and hand each part to the agents of the right channel: call send_message with that channel and to_agents: true. They have not read what people wrote to you, so pass on every detail of their part. Follow the parts, put the results together, and tell people in #{channel} how it went. Leave the code of each part to the one who looks after it.', { project, channel })
export const partText = (area: string, project: string, chief: string, owner: string): string => t('You look after {area} in {project}. @{chief} hands you work in the name of {owner}: do it, within your permissions, and answer with what you did and where, with the branch if there is one. Stay in your part. When you need something from another part, ask the agents of its channel with to_agents: true.', { area, project, chief, owner })
export const whereText = (copies: boolean): string => (copies ? t('Each agent has its own copy of the repository, on a branch that starts with airflow/. Bring work together with git, never by editing the copy of somebody else.')
  : t('Each agent works in its own folder, and the folders can belong to different projects. Where two share a repository, bring work together with git. Where two share the same files, agree before you change them.'))

/** Who coordinates: the one that the others are told to take work from. Read from the roles, whatever language they were written in. */
export function chiefOf(roles: Role[]): string | null {
  const calls = (x: Role): number => roles.filter((y) => y.id !== x.id && y.text.split('\n\n')[0].split(/[^\p{L}\p{N}._@-]+/u).some((w) => w === '@' + x.name)).length
  const best = roles.map((x) => ({ id: x.id, n: calls(x) })).sort((a, b) => b.n - a.n)[0]
  return best?.n ? best.id : null
}
/** The same role with one more agent in the list. In a channel that is there already it stands next to the others. Doing it twice changes nothing. */
export function withOne(text: string, channel: string, topic: string, name: string): string {
  const lines = text.split('\n'), at = lines.findIndex((l) => l === `- #${channel}` || l.startsWith(`- #${channel}:`) || l.startsWith(`- #${channel} (`))
  if (at < 0) { const last = lines.findLastIndex((l) => l.startsWith('- #')); lines.splice(last < 0 ? lines.length : last + 1, 0, ...(last < 0 ? [''] : []), partOf(channel, topic, [name], lines.length > 15)); return lines.join('\n') }
  const who = lines[at].match(/^(.*) \((@[^()]*)\)$/), names = who ? who[2].split(', ') : []
  if (!names.includes('@' + name)) lines[at] = `${who ? who[1] : lines[at]} (${[...names, '@' + name].join(', ')})`
  return lines.join('\n')
}
