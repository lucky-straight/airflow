// Names for the areas of a team that is made from chats, so that nobody has to think of them.

/** The name of a channel, or of an agent. Whole words, while they fit. */
export const tidy = (x: string): string => {
  const words = x.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')
  if (words.length <= 20) return words
  const cut = words.slice(0, 21).lastIndexOf('-')
  return cut > 0 ? words.slice(0, cut) : words.slice(0, 20)
}
const last = (dir: string | null): string => dir?.split(/[\\/]/).filter(Boolean).at(-1) ?? ''
/** A chat that is alone in its folder takes the name of the folder. The others take the first words of their title. */
export function areaNames(chats: { title: string; dir: string | null }[], taken: string[]): string[] {
  const used = new Set(taken.map(tidy)), folders = chats.map((x) => tidy(last(x.dir)))
  return chats.map((x, i) => {
    const alone = folders[i] && folders.filter((f) => f === folders[i]).length === 1
    const name = (alone ? folders[i] : tidy(tidy(x.title).split('-').slice(0, 3).join('-'))) || folders[i] || 'chat'
    let own = name
    for (let n = 2; used.has(own); n++) own = `${name.slice(0, 17).replace(/-+$/, '')}-${n}`
    used.add(own)
    return own
  })
}
