interface Peer { seen: number; visible: boolean }

export class Election {
  private peers = new Map<string, Peer>()
  seen(id: string, visible: boolean, now: number) { this.peers.set(id,{visible,seen:now}) }
  leave(id: string) { this.peers.delete(id) }
  get size() { return this.peers.size }
  leader(now: number) {
    let best: string | undefined
    let visible = false
    for (const [id,peer] of this.peers) {
      if (now-peer.seen > 720) { this.peers.delete(id); continue }
      if (!best || (peer.visible && !visible) || (peer.visible === visible && id < best)) {
        best = id
        visible = peer.visible
      }
    }
    return best
  }
}
