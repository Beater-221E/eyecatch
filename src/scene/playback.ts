// All transport times are in milliseconds. Sample once before drawing the
// viewports, clamp the last pose on one-shot playback, and carry loop overrun.
export const speeds = [.25,.5,.75,1,1.25,1.5,2]
export function advance(time:number,delta:number,duration:number,rate:number,repeat:boolean) {
  if (!duration) return time+delta
  const next=time+Math.max(0,delta)*rate
  return repeat ? next%duration : Math.min(next,duration)
}

export function clockText(time:number) {
  const ticks=Math.max(0,Math.floor(time/100))
  return Math.floor(ticks/600)+':'+String(Math.floor(ticks/10)%60).padStart(2,'0')+'.'+ticks%10
}
export interface Transport {
  seek(ms:number):void
  toggle():void
  paused():boolean
  time():number
}
