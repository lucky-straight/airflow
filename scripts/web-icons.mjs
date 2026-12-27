// Makes the icons of the web app from the one of the desktop app.
// Usage: node scripts/web-icons.mjs (needs `npm install`, it draws with the Electron that is already here)
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { _electron } from 'playwright-core'
import electron from 'electron'
const out = 'src/web/public', svg = readFileSync('build/icon.svg', 'utf8').replace('<svg ', '<svg width="1024" height="1024" ')
const app = await _electron.launch({ executablePath: electron, args: ['scripts/blank.cjs'] }), page = await app.firstWindow()
// A phone cuts its own shape out of the last two, so they fill the square and keep the drawing in the middle.
for (const [name, side, fill] of [['icon-192', 192, 0], ['icon-512', 512, 0], ['icon-mask', 512, 1], ['icon-180', 180, 1]]) {
  const url = await page.evaluate(async ([svg, side, fill]) => {
    const i = new Image(); i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await i.decode()
    const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = c.height = side
    if (fill) { x.drawImage(i, 0, 0, side, side); const [r, g, b] = x.getImageData(side / 2, side * 0.14, 1, 1).data; x.fillStyle = `rgb(${r},${g},${b})`; x.fillRect(0, 0, side, side) }
    x.drawImage(i, 0, 0, side, side); return c.toDataURL('image/png')
  }, [svg, side, fill])
  writeFileSync(`${out}/${name}.png`, Buffer.from(url.split(',')[1], 'base64'))
}
copyFileSync('build/icon.svg', `${out}/icon.svg`)
await app.close()
