import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter/index.css'
import './styles.css'
import { App } from './App.tsx'
import { followKeyboard } from './keyboard.ts'
import { start } from './store.ts'
/** One broken view must not leave an empty window. */
class Guard extends Component<{ children: ReactNode }, { failed: string | null }> {
  state = { failed: null as string | null }
  static getDerivedStateFromError(e: Error): { failed: string } { return { failed: e.message } }
  render(): ReactNode {
    return this.state.failed === null ? this.props.children : <div className="empty"><h3>Oops, something broke in here</h3><p>{this.state.failed}</p><button className="button primary" onClick={() => location.reload()}>Try again</button></div>
  }
}
/** What the person points with, for the looks that only make sense with it. A tablet can have both. */
const kind = document.documentElement.classList
kind.toggle('mouse', matchMedia('(hover: hover)').matches)
for (const e of ['pointerdown', 'pointermove'] as const) window.addEventListener(e, (x) => { kind.toggle('mouse', x.pointerType === 'mouse'); if (e === 'pointerdown') kind.remove('keys') }, { passive: true, capture: true })
window.addEventListener('keydown', (x) => { if (x.key === 'Tab') kind.add('keys') }, true)

followKeyboard()
createRoot(document.getElementById('root')!).render(<Guard><App /></Guard>)
void start()
