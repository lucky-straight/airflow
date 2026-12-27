// The browser's WebSocket, with the names that the ws package uses. A browser does not show the pings of the server,
// so silence is broken by asking a small question now and then.
import { EventEmitter } from './events.ts'
export default class Socket extends EventEmitter {
  private ws: WebSocket
  private over = false
  constructor(url: string) {
    super()
    const ws = (this.ws = new WebSocket(url)), early = setTimeout(() => this.terminate(), 10_000)
    const beat = setInterval(() => { if (ws.readyState === 1) ws.send('{"t":"beat","rid":0}') }, 30_000)
    ws.onopen = () => clearTimeout(early)
    ws.onmessage = (e) => this.emit('message', e.data)
    ws.onclose = () => { clearTimeout(early); clearInterval(beat); this.end() }
  }
  private end(): void { if (!this.over) { this.over = true; this.emit('close') } }
  send(data: string): void { if (this.ws.readyState === 1) this.ws.send(data) }
  close(): void { this.ws.close() }
  /** A dead connection can take minutes to close by itself. Nobody waits for that. */
  terminate(): void { this.ws.onmessage = null; this.ws.close(); this.end() }
}
