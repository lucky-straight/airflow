// A page that an agent made, in a corner of its own: it can run, but it reaches neither the app nor the network.
addEventListener('message', function (e) { if (e.source !== parent || typeof e.data !== 'string') return; document.open(); document.write(e.data); document.close() }, { once: true })
