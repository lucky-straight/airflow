// People who show hidden files also see the ones that make up the dmg window, on top of the picture. This puts them far below it.
// The dmg tool knows how to do it, but the settings of electron-builder have no word for it, so they are added after its check.
exports.default = ({ packager }) => {
  // The helper of the terminal loses the permission to run on the way through npm, and an installed app cannot always give it back.
  for (const arch of ['arm64', 'x64']) { const f = require('node:path').join(__dirname, `../node_modules/node-pty/prebuilds/darwin-${arch}/spawn-helper`); if (require('node:fs').existsSync(f)) require('node:fs').chmodSync(f, 0o755) }
  const list = packager.config.dmg?.contents
  if (!list || list.some((c) => c.type === 'position')) return
  ;['.background.tiff', '.VolumeIcon.icns', '.DS_Store', '.fseventsd', '.Trashes'].forEach((path, i) => list.push({ type: 'position', path, x: 100 + i * 130, y: 1000 }))
}
