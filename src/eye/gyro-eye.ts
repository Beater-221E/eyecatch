import type { EyeSample, Vec3 } from '../core/types.ts'
import { add, clamp, type EyeSource } from './eye-source.ts'

export class GyroEye implements EyeSource {
  center: Vec3 = [0,0,500]
  private origin?: [number,number]
  private sample?: EyeSample
  private generation = 0
  async start() {
    const current = ++this.generation
    if (!('DeviceOrientationEvent' in window)) throw Error('当前设备不支持方向传感器')
    const Sensor = DeviceOrientationEvent as typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> }
    if (Sensor.requestPermission && await Sensor.requestPermission() !== 'granted')
      throw Error('方向传感器未获授权')
    if (current !== this.generation) return
    window.addEventListener('deviceorientation',this.onMotion)
    screen.orientation?.addEventListener('change',this.reset)
  }
  private onMotion = ({gamma,beta}: DeviceOrientationEvent) => {
    if (gamma == null || beta == null) return
    this.origin ??= [gamma,beta]
    const x = clamp((gamma-this.origin[0])*4,-140,140)
    const y = clamp((beta-this.origin[1])*4,-80,80)
    const a = (screen.orientation?.angle ?? 0)*Math.PI/180
    this.sample = { source:'gyro', tMs: performance.now(), confidence:.8,
      p: [x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a),0] }
  }
  reset = () => { this.origin = this.sample = undefined }
  stop() {
    this.generation++
    window.removeEventListener('deviceorientation',this.onMotion)
    screen.orientation?.removeEventListener('change',this.reset)
    this.reset()
  }
  poll(now: number): EyeSample | null {
    if (!this.sample || now-this.sample.tMs > 800) return null
    return { ...this.sample, p:add(this.center,this.sample.p) }
  }
}
