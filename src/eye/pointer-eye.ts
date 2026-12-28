import type { EyeSample, Vec3 } from '../core/types.ts'
import { add, clamp, type EyeSource } from './eye-source.ts'

export class PointerEye implements EyeSource {
  center: Vec3 = [0,0,500]
  offset: Vec3 = [0,0,0]
  private target: HTMLElement
  active = false
  constructor(target: HTMLElement) { this.target = target }
  async start() {
    this.target.addEventListener('pointermove',this.move)
    this.target.addEventListener('pointerdown',this.move)
  }
  stop() {
    this.target.removeEventListener('pointermove',this.move)
    this.target.removeEventListener('pointerdown',this.move)
    this.reset()
  }
  private move = (event: PointerEvent) => {
    const b = this.target.getBoundingClientRect()
    if (!b.width || !b.height) return
    const u = (event.clientX-b.left)/b.width-.5, v = .5-(event.clientY-b.top)/b.height
    this.offset = [clamp(u*300,-150,150),clamp(v*172,-86,86),0]
    this.active = true
  }
  reset() { this.offset = [0,0,0]; this.active = false }
  poll(now: number): EyeSample {
    return { source:'pointer', tMs:now, p:add(this.center,this.offset), confidence:1 }
  }
}

export class AutoEye implements EyeSource {
  center: Vec3 = [0,0,500]
  async start() {}
  stop() {}
  poll(now: number): EyeSample {
    return {source:'auto', tMs:now, confidence:1,
      p:add(this.center,[95*Math.sin(now*.0008),35*Math.sin(now*.0013),24*Math.sin(now*.0005)])}
  }
}
