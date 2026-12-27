// Commands that somebody wrote in a message, made ready for the terminal of the person who presses Run.
const SHELLS = new Set(['sh', 'bash', 'zsh', 'shell', 'shellscript', 'console', 'terminal', 'shell-session', 'powershell', 'ps1', 'cmd'])
const STARTS = /^(?:\$ |% )?(?:(?:sudo|cd|npm|npx|pnpm|yarn|bun|bunx|deno|node|git|gh|python3?|pip3?|uv|uvx|poetry|docker|docker-compose|make|cargo|go|ruby|bundle|rails|php|composer|brew|mkdir|ls|cat|cp|mv|curl|open|export|flutter|dart|swift|dotnet|mvn|gradle|terraform|kubectl)(?:\s|$)|\.\.?\/)/
/** Is this block something for a terminal? Blocks without a language are recognised by how every line starts. */
export function isCommand(lang: string | null, text: string): boolean {
  if (!text.trim() || text.length > 4000) return false
  if (lang) return SHELLS.has(lang.toLowerCase())
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  return lines.length > 0 && lines.length <= 12 && lines.every((l) => STARTS.test(l))
}
/** Cuts a comment at the end of a line, unless the # is inside quotes. */
function bare(line: string): string {
  let quote = ''
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '\\' && quote !== "'") i++
    else if (quote) { if (c === quote) quote = '' } else if (c === '"' || c === "'" || c === '`') quote = c
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i).trimEnd()
  }
  return line.trimEnd()
}
/** Shells take comments for words, and a slow command eats the lines that wait behind it. So comments go, and simple lines become one. */
export function ready(text: string, windows = false): string {
  // Hidden characters could show one command and run another.
  const clean = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '')
  const session = /^(?:\$|%|>) /m.test(clean), raw = clean.split('\n').flatMap((l) => (session ? (/^\s*(?:\$|%|>) /.test(l) ? [l.replace(/^\s*(?:\$|%|>) /, '')] : []) : [l]))
  if (raw.some((l) => /<<|\\$|`$|^\s*(?:if|for|while|case|function|until)\b|[{(]\s*$|^\s*[})]/.test(l))) return raw.join('\n').trim()
  const lines = raw.map((l) => bare(l).trim()).filter(Boolean)
  // Windows PowerShell knows no &&.
  return lines.join(windows ? '; ' : ' && ')
}
const LOCAL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{2,5})?(?:\/[^\s"'<>)\]]*)?/i
/** The page that a command just opened on this computer. */
export function localUrl(text: string): string | null {
  const plain = text.replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '').replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
  return tidyLocal(plain.match(LOCAL)?.[0] ?? '')
}
export function tidyLocal(raw: string): string | null {
  try {
    const u = new URL(/^\d{2,5}$/.test(raw.trim()) ? `http://localhost:${raw.trim()}` : /^https?:/i.test(raw.trim()) ? raw.trim() : `http://${raw.trim()}`)
    if (u.hostname === '0.0.0.0' || u.hostname === '[::]') u.hostname = 'localhost'
    return isLocal(u.href) ? u.href : null
  } catch { return null }
}
export const isLocal = (url: string): boolean => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && !u.username } catch { return false } }
