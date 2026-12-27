// Where a skill comes from, out of whatever people paste: `owner/name`, a GitHub address, or the install command that a directory shows.
const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/

/** `want` is the skill that the text points at, if it points at one. */
export function skillSource(text: string): { repo: string; want: string } {
  const x = text.trim()
  // MCP Market lets only browsers in, so its pages cannot be read from here.
  if (/^(https?:\/\/)?(www\.)?mcpmarket\.com\b/i.test(x)) throw new Error('MCP Market opens only in a browser. Copy the GitHub link or the install command from that page')
  const words = x.split(/\s+/), add = words.indexOf('add')
  if (/^(npx|bunx|pnpm|yarn|skills|skillfish)$/.test(words[0]) && add > 0) {
    const flag = words.findIndex((w) => w === '--skill' || w === '-s'), rest = words.slice(add + 1).filter((w, i, all) => !w.startsWith('-') && !all[i - 1]?.startsWith('-'))
    const from = skillSource(rest[0] ?? '')
    return { repo: from.repo, want: (flag > 0 ? words[flag + 1] : rest[1]) ?? from.want }
  }
  const parts = x.replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').split(/[?#]/)[0].split('/').filter(Boolean), repo = parts.slice(0, 2).join('/').replace(/\.git$/, '')
  if (!REPO.test(repo)) throw new Error('write it like owner/name, or paste its GitHub address')
  // An address inside a repository goes on with tree or blob, the branch, and the folder.
  const inside = /^(tree|blob)$/.test(parts[2] ?? '') ? parts.slice(4).filter((p) => !/^SKILL\.md$/i.test(p)) : []
  return { repo, want: decodeURIComponent(inside.at(-1) ?? '') }
}
