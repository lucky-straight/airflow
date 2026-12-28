// The keyboard of a phone. Some browsers make the page smaller when it comes out. Others leave the page as it is, slide it up
// and cover the rest, so the box to write in ends up away from the keyboard. Here we measure what is really in sight.
/** `inner` is the height the page thinks it has, `seen` the part in sight, `top` how far it slid. `tall` is the height without a keyboard. */
export function keyboardOf(o: { writing: boolean; scale: number; tall: number; inner: number; seen: number; top: number }): { above: number; keyboard: number } | null {
  // Small differences are the bars of the browser, and somebody who zooms in is not writing.
  if (!o.writing || o.scale > 1.01 || o.tall - o.seen < 120) return null
  return { above: Math.max(0, Math.round(o.top)), keyboard: Math.max(0, Math.round(o.inner - o.seen - o.top)) }
}
const WRITES = 'textarea, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="button"])'
export function followKeyboard(): void {
  const view = window.visualViewport, root = document.documentElement
  if (!view || !matchMedia('(pointer: coarse)').matches) return
  let tall = 0, wide = 0
  const look = (): void => {
    // Turning the phone starts the count again.
    if (view.width !== wide && view.scale <= 1.01) { wide = view.width; tall = 0 }
    if (view.scale <= 1.01) tall = Math.max(tall, view.height)
    // Safari slides the whole page to show the box. It is in sight anyway, so the page goes back to its place.
    const writing = !!document.activeElement?.matches(WRITES)
    if (writing && window.scrollY && tall - view.height >= 120) window.scrollTo(0, 0)
    const k = keyboardOf({ writing, scale: view.scale, tall, inner: root.clientHeight, seen: view.height, top: view.offsetTop })
    root.classList.toggle('keyboard-out', !!k)
    if (k) { root.style.setProperty('--above', k.above + 'px'); root.style.setProperty('--keyboard', k.keyboard + 'px') }
  }
  view.addEventListener('resize', look); view.addEventListener('scroll', look)
  document.addEventListener('focusin', look); document.addEventListener('focusout', () => setTimeout(look, 60))
  look()
}
