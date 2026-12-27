// The drawings of the app. Same hand as the faces: black ink, white paper, pastel shapes behind.
import type { ReactNode } from 'react'
import { Logo } from './ui.tsx'

const INK = '#1f1f1f', PAPER = '#fff'
const line = { fill: 'none', stroke: INK, strokeWidth: 2.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
const card = { fill: PAPER, stroke: INK, strokeWidth: 2.2, strokeLinejoin: 'round' as const }

/** Puff, the cloud that lives here. */
export const Puff = ({ x = 0, y = 0, scale = 1, mood = 'happy', className = 'bob' }: { x?: number; y?: number; scale?: number; mood?: 'happy' | 'sleepy' | 'wow' | 'wink'; className?: string }): ReactNode => (
  <g transform={`translate(${x} ${y}) scale(${scale})`}><g className={className}>
    <path {...card} strokeWidth={2.2 / scale} d="M30 72C15 72 6 63 6 51c0-11 8-19 19-20C28 17 40 8 55 8c16 0 28 10 31 24 13 0 23 8 23 20s-10 20-24 20Z" />
    <path d="M18 62c4 5 10 6 16 6h48c9 0 16-2 20-7" fill="none" stroke="#dfe7f2" strokeWidth="4" strokeLinecap="round" />
    {mood === 'sleepy' ? <path {...line} d="M38 45q4 4 8 0M65 45q4 4 8 0" /> : mood === 'wink' ? <><circle className="blink" cx="43" cy="43" r="3.2" fill={INK} /><path {...line} d="M65 43h8" /></> : <g className="blink" fill={INK}><circle cx="43" cy="43" r="3.2" /><circle cx="69" cy="43" r="3.2" /></g>}
    <circle cx="35" cy="52" r="4" fill="#ffc9c0" /><circle cx="77" cy="52" r="4" fill="#ffc9c0" />
    {mood === 'wow' ? <ellipse cx="56" cy="54" rx="3.6" ry="4.6" fill={INK} /> : mood === 'sleepy' ? <path {...line} d="M53 53q3 2 6 0" /> : <path d="M49 50q7 9 14 0Z" fill={INK} stroke={INK} strokeWidth="2" strokeLinejoin="round" />}
  </g></g>
)
const Plane = ({ x, y, className = '', scale = 1 }: { x: number; y: number; className?: string; scale?: number }): ReactNode => (
  <g transform={`translate(${x} ${y}) scale(${scale})`}><g className={className}><path {...card} d="M0 14 38 0 26 32 17 20Z" /><path {...line} d="M38 0 17 20l-1 11 6-7" /></g></g>
)
const Spark = ({ x, y, color = '#ffb703', delay = 0 }: { x: number; y: number; color?: string; delay?: number }): ReactNode => (
  <path className="twinkle" style={{ animationDelay: `${delay}s` }} fill={color} d={`M${x} ${y - 8}q1.500 6.500 8 8q-6.500 1.500-8 8q-1.500-6.500-8-8q6.500-1.500 8-8Z`} />
)
const Blob = ({ color, flip }: { color: string; flip?: boolean }): ReactNode => (
  <path fill={color} transform={flip ? 'translate(240 0) scale(-1 1)' : undefined} d="M40 40C62 12 104 20 134 14s72 6 84 42-6 74-40 84-66 2-100 6-58-12-62-44 6-38 24-62Z" />
)
const SCENES = {
  mail: <><Blob color="#cfe3fb" /><Puff x={66} y={52} scale={1} mood="sleepy" /><g className="zzz" fill={INK} fontSize="15" fontWeight="700"><text x="172" y="58">z</text><text x="184" y="44">z</text><text x="198" y="28">z</text></g><Plane x={30} y={108} scale={0.7} className="drift" /></>,
  plug: <><Blob color="#fde3b4" flip /><path {...line} className="dash" d="M8 118c26 0 24-26 48-26" /><g className="plugin"><path {...card} d="M56 80h16a12 12 0 0 1 0 24H56Z" /><path {...line} strokeWidth="4" d="M85 87h9M85 97h9" /></g><path {...card} d="M108 78h14v28h-14a7 7 0 0 1-7-7V85a7 7 0 0 1 7-7Z" /><Puff x={116} y={44} mood="wow" /><Spark x={98} y={64} /><Spark x={86} y={122} color="#ff7a45" delay={0.4} /></>,
  board: <><Blob color="#d5ecd3" /><g className="lift a"><rect {...card} x="34" y="40" width="50" height="40" rx="8" /><path {...line} d="M43 53h26M43 64h16" /></g><g className="lift b"><rect {...card} x="156" y="34" width="50" height="40" rx="8" fill="#ffe08a" /><path {...line} d="m170 54 6 6 14-14" /></g><g className="lift c"><rect {...card} x="164" y="92" width="46" height="36" rx="8" /><path {...line} d="M173 105h24M173 115h13" /></g><Puff x={62} y={72} scale={0.95} mood="wink" /></>,
  vote: <><Blob color="#e5d8f8" flip /><g className="lift a"><rect {...card} x="28" y="34" width="66" height="28" rx="14" /><path {...line} stroke="#1f8a4c" d="m44 48 6 6 12-12" /></g><g className="lift b"><rect {...card} x="150" y="30" width="60" height="28" rx="14" /><path {...line} stroke="#d23c4b" d="m174 38 12 12m0-12-12 12" /></g><Puff x={66} y={66} mood="wink" /></>,
  mention: <><Blob color="#fbd3dd" /><g className="lift a"><circle {...card} cx="58" cy="54" r="22" /><path {...line} d="M66 54a8 8 0 1 0-3 6m3-14v11q1 5 6 3a14 14 0 1 0-6 8" /></g><Puff x={92} y={58} /><Spark x={200} y={44} /><Spark x={42} y={104} color="#ff5c88" delay={0.6} /></>,
  files: <><Blob color="#fde3b4" flip /><g className="lift a"><path {...card} d="M34 40h26l12 12v34H34Z" /><path {...line} d="M43 62h20M43 73h14" /></g><g className="lift b"><rect {...card} x="160" y="34" width="48" height="38" rx="8" fill="#cfe8cf" /><path {...line} d="m166 64 11-12 8 8 6-6 11 10" /></g><g className="lift c"><path {...card} d="M168 90h24l11 11v30h-35Z" fill="#fbd3dd" /><path {...line} d="m180 108-6 6 6 6m10-12 6 6-6 6" /></g><Puff x={62} y={66} mood="happy" /></>,
  repo: <><Blob color="#cfe3fb" flip /><path {...line} strokeWidth="3" className="grow" d="M44 128V36M44 104c0-24 34-12 34-38V52" /><circle {...card} cx="44" cy="32" r="8" /><circle {...card} cx="78" cy="46" r="8" fill="#9be3ae" /><circle {...card} cx="44" cy="128" r="8" fill="#ffd166" /><Puff x={100} y={56} /></>,
  search: <><Blob color="#fde3b4" /><Puff x={62} y={54} mood="wow" /><g className="scan"><circle cx="146" cy="84" r="24" fill="#dff1ff" fillOpacity=".75" stroke={INK} strokeWidth="2.600" /><path {...line} strokeWidth="6" d="m164 102 18 18" /></g></>,
  sky: <><Blob color="#cfe3fb" /><Plane x={164} y={26} className="drift" /><path {...line} strokeDasharray="1 7" d="M38 118c30 14 56-2 78-14" opacity=".5" /><Puff x={50} y={48} scale={1.1} /><Spark x={40} y={44} /><Spark x={196} y={104} color="#ff7a45" delay={0.5} /></>,
  party: <><Blob color="#d5ecd3" flip /><Puff x={62} y={52} scale={1.05} className="hop" />{[[34, 40, '#ff7a45'], [58, 26, '#3b82f6'], [96, 22, '#f2b705'], [140, 24, '#ff5c88'], [178, 34, '#2fa36b'], [204, 62, '#8b5cf6'], [28, 82, '#f2b705'], [206, 100, '#ff7a45']].map(([x, y, c], i) => <rect key={i} className="confetti" style={{ animationDelay: `${i * 0.13}s` }} x={x} y={y} width="8" height="8" rx="2.500" fill={c as string} transform={`rotate(${i * 27} ${x} ${y})`} />)}</>,
  locked: <><Blob color="#e5d8f8" /><Puff x={56} y={46} mood="wink" /><g className="lift b"><path {...line} strokeWidth="4" d="M160 88V76a14 14 0 0 1 28 0v12" /><rect {...card} x="150" y="86" width="48" height="38" rx="9" fill="#ffd166" /><circle cx="174" cy="102" r="4" fill={INK} /><path {...line} strokeWidth="3" d="M174 104v8" /></g></>,
  terminal: <><Blob color="#cfe3fb" /><g className="lift a"><rect {...card} x="34" y="36" width="104" height="68" rx="12" fill="#2d2c2a" /><path {...line} stroke="#ff9a57" strokeWidth="3.400" d="m50 58 10 9-10 9" /><path {...line} stroke="#f7f6f4" strokeWidth="3.400" d="M68 78h22" className="blink" /></g><Puff x={140} y={62} scale={0.95} mood="happy" /></>,
  preview: <><Blob color="#fde3b4" flip /><g className="lift b"><rect {...card} x="92" y="32" width="112" height="76" rx="12" /><path {...line} d="M92 50h112" /><circle cx="103" cy="41" r="2.600" fill="#d23c4b" /><circle cx="112" cy="41" r="2.600" fill="#f2b705" /><circle cx="121" cy="41" r="2.600" fill="#1f8a4c" /><rect x="104" y="60" width="36" height="36" rx="8" fill="#e5d8f8" /><path {...line} d="M150 66h40m-40 12h30m-30 12h36" /></g><Puff x={36} y={60} mood="wow" /></>,
  wiki: <><Blob color="#d5ecd3" flip /><g className="lift a"><path {...card} d="M30 48c14-6 26-5 38 2v58c-12-7-24-8-38-2Z" /><path {...card} d="M106 48c-14-6-26-5-38 2v58c12-7 24-8 38-2Z" fill="#fff6e0" /><path {...line} d="M39 62c7-2 13-1 20 1m-20 12c7-2 13-1 20 1m18-13c7-2 13-3 20-1M77 76c7-2 13-3 20-1" /></g><Puff x={108} y={54} scale={0.95} mood="happy" /><Spark x={206} y={42} /></>,
  skills: <><Blob color="#fbd3dd" /><Puff x={50} y={56} mood="wow" /><g className="lift b"><path {...line} strokeWidth="6" d="m158 116 34-44" /><path fill="#ffd166" stroke={INK} strokeWidth="2.2" strokeLinejoin="round" d="m198 40 5 13 14 1-11 9 4 13-12-7-12 7 4-13-11-9 14-1Z" /></g><Spark x={150} y={48} color="#3b82f6" /><Spark x={44} y={40} color="#ff7a45" delay={0.5} /></>,
  oops: <><Blob color="#fbd3dd" flip /><Puff x={64} y={56} mood="wow" /><path {...line} d="m96 36 8 10-8 6 10 8" stroke="#f2b705" strokeWidth="4" /></>
} satisfies Record<string, ReactNode>
export type SceneName = keyof typeof SCENES
export const Scene = ({ name, width = 240 }: { name: SceneName; width?: number }): ReactNode => <svg className="scene" viewBox="0 0 240 160" width={width} height={(width * 2) / 3} aria-hidden>{SCENES[name]}</svg>

/** Puff with the agents flying around: the first thing people see in an empty place. */
export const Crew = ({ kinds = ['claude-code', 'codex', 'opencode', 'cursor', 'goose', 'hermes-agent'] }: { kinds?: string[] }): ReactNode => (
  <div className="crew" aria-hidden><Scene name="sky" width={300} />{kinds.slice(0, 6).map((k, i) => <span key={k} className={`fly f${i}`}><Logo kind={k} size={34 + (i % 3) * 5} /></span>)}</div>
)
