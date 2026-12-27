// Code in colours, the same ones people know from their editor.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { HLJSApi } from 'highlight.js'
import { CodeBox } from './ui.tsx'

// It knows many languages and weighs a lot, so it is loaded with the first piece of code.
let hljs: HLJSApi | null = null
const LANGS: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', json: 'json', jsonc: 'json', py: 'python', rb: 'ruby', rs: 'rust', go: 'go', java: 'java', kt: 'kotlin', swift: 'swift',
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', m: 'objectivec', php: 'php', sh: 'bash', zsh: 'bash', bash: 'bash', yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', env: 'ini', html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', vue: 'xml', svelte: 'xml', plist: 'xml',
  css: 'css', scss: 'scss', less: 'less', sql: 'sql', md: 'markdown', mdx: 'markdown', lua: 'lua', pl: 'perl', r: 'r', graphql: 'graphql', gql: 'graphql', diff: 'diff', patch: 'diff', wat: 'wasm', vb: 'vbnet', dockerfile: 'bash', makefile: 'makefile', gitignore: 'bash'
}
export const langOf = (path: string): string | undefined => { const name = path.split('/').at(-1)!.toLowerCase(); return LANGS[name.split('.').at(-1)!] }
const safe = (s: string): string => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** Colours a text and gives it back line by line. A colour that goes over several lines is closed and opened again on each of them. */
function colour(text: string, lang: string | undefined): string[] {
  if (!hljs || !lang || !hljs.getLanguage(lang) || text.length > 400_000) return text.split('\n').map(safe)
  const open: string[] = []
  return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value.split('\n').map((line) => {
    const before = open.join('')
    for (const [tag] of line.matchAll(/<span[^>]*>|<\/span>/g)) if (tag === '</span>') open.pop(); else open.push(tag)
    return before + line + '</span>'.repeat(open.length)
  })
}
function useColours(): boolean {
  const [ready, setReady] = useState(!!hljs)
  useEffect(() => { if (!hljs) void import('highlight.js/lib/common').then((m) => { hljs = m.default; setReady(true) }) }, [])
  return ready
}
/** A whole file. */
export function Code({ text, path }: { text: string; path: string }): ReactNode {
  const ready = useColours(), shown = text.slice(0, 400_000)
  const html = useMemo(() => colour(shown, langOf(path)).join('\n'), [shown, path, ready])
  return <CodeBox text={text} open><code dangerouslySetInnerHTML={{ __html: html }} /></CodeBox>
}
const HEAD = /^(\+\+\+ |--- |diff |index |new file|deleted file|old mode|new mode|similarity|rename |Binary )/
/** The lines that came and went. */
export function Patch({ text, path, limit }: { text: string; path?: string; limit?: number }): ReactNode {
  const ready = useColours()
  const lines = useMemo(() => {
    const all = text.split('\n').slice(0, 3000)
    let inside = false
    const kinds = all.map((x) => { if (x[0] === '@') { inside = true; return 'hunk' } if (!inside && HEAD.test(x)) return 'info'; if (x.startsWith('diff ')) { inside = false; return 'info' } return x[0] === '+' ? 'add' : x[0] === '-' ? 'del' : '' })
    const lang = langOf(path ?? text.match(/^\+\+\+ b?\/?(.+)$/m)?.[1] ?? '')
    // What was and what is are coloured on their own, so that a line taken out never confuses the ones that stay.
    const only = (skip: string): Map<number, string> => { const at = kinds.flatMap((k, i) => (k === 'info' || k === 'hunk' || k === skip ? [] : [i])), html = colour(at.map((i) => all[i].slice(1)).join('\n'), lang); return new Map(at.map((i, n) => [i, html[n]])) }
    const now = only('del'), then = only('add')
    return all.map((x, i) => ({ kind: kinds[i], html: kinds[i] === 'info' || kinds[i] === 'hunk' ? safe(x) : safe(x.slice(0, 1)) + ((kinds[i] === 'del' ? then : now).get(i) ?? '') }))
  }, [text, path, ready])
  return <CodeBox text={text} limit={limit}><span className="diff">{lines.map((x, i) => <span key={i} className={x.kind} dangerouslySetInnerHTML={{ __html: x.html + '\n' }} />)}</span></CodeBox>
}
