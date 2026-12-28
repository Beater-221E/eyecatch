import type {Preferences} from './bridge.ts'
import type {Display} from './layout.ts'

export const rates=[15,30,60,120,'system'] as const
// The shared wall advances once for the entire group. Changing the selected
// screen during a drag must not change this clock.
export function refreshRate(displays:readonly Pick<Display,'hz'>[],limit:Preferences['fps']='system') {
  const hz=displays.length?Math.min(...displays.map(({hz})=>hz && isFinite(hz) && hz>1?hz:60)):60
  return limit==='system'?hz:Math.min(hz,limit)
}

export class Cadence {
  private next=0
  private period=1000/30
  set(fps:number) {
    this.period=1000/fps
    this.next=0
  }
  due(now:number,dirty=false) {
    if(!dirty && now+.6<this.next) return false
    // Keep sub-frame remainders, without catching up after a stalled render.
    this.next=(!dirty && this.next && Math.abs(now-this.next)<this.period?this.next:now)+this.period
    return true
  }
  delay(now:number,vsync:number) {
    return Math.max(0,this.next-now-1000/vsync-1.5)
  }
}
