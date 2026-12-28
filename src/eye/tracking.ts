import type { EyeSample, Vec3 } from '../core/types.ts'
import { EyePipeline } from './filters.ts'
import { GyroEye } from './gyro-eye.ts'
import { MediaPipeEye } from './mediapipe-eye.ts'
import { AutoEye, PointerEye } from './pointer-eye.ts'
import { defaultCalibration, type Calibration } from './eye-source.ts'

export class Tracking {
  private pointer: PointerEye
  private auto = new AutoEye()
  private gyro = new GyroEye()
  private pipeline = new EyePipeline()
  camera = new MediaPipeEye()
  mode: EyeSample['source'] = 'pointer'
  calibration: Calibration
  private cameraReady = false
  private canPoint: boolean
  changed = () => {}
  error = (_error: unknown) => {}
  set smoothing(value: number) { this.pipeline.smoothing = value }
  get smoothing() { return this.pipeline.smoothing }

  constructor(canvas: HTMLCanvasElement, cal = defaultCalibration) {
    this.calibration = cal
    this.canPoint = matchMedia('(any-pointer: fine)').matches || navigator.maxTouchPoints > 0
    this.pointer = new PointerEye(canvas)
    void this.pointer.start()
    this.camera.onError = msg => this.fallback(msg)
    this.camera.onReady = () => { this.cameraReady = true }
  }
  private fallback(msg: unknown) {
    this.error(msg)
    const tryGyro = this.mode === 'camera' && 'DeviceOrientationEvent' in window
    void this.setMode(this.canPoint || this.pointer.active ? 'pointer' : tryGyro ? 'gyro' : 'auto')
  }
  async setMode(mode: EyeSample['source']) {
    this.camera.stop()
    this.gyro.stop()
    this.cameraReady = false
    this.pipeline.reset()
    this.mode = mode
    this.changed()
    try {
      if (mode === 'camera') {
        await this.camera.start(this.calibration)
      }
      if (mode === 'gyro') await this.gyro.start()
    } catch (err) {
      if (this.mode === mode) this.fallback(err)
    }
  }
  reset(cal = this.calibration) {
    this.calibration = cal
    this.camera.setCalibration(cal)
    this.pipeline.reset()
    this.gyro.reset()
    this.pointer.reset()
  }
  get status() {
    if (this.mode !== 'camera') return ''
    if (!this.cameraReady) return '正在启动本地摄像头…'
    if (this.pipeline.holding) return '暂时丢失，保持视点'
    return this.pipeline.tracking ? '' : '等待人脸，保持中心视点'
  }
  /** Signed camera travel in radians. Right and up are positive. */
  angles(now: number): {yaw:number,pitch:number} {
    if (this.mode !== 'camera') return {yaw:0,pitch:0}
    return this.pipeline.sampleAngles(now,this.camera.poll(now),this.calibration)
  }
  get neutralAngles() {return this.pipeline.neutralAngles}
  sample(now: number, center: Vec3) {
    this.gyro.center = this.pointer.center = this.auto.center = center
    if (this.mode === 'camera')
      return this.pipeline.sampleBearing(now,center,this.camera.poll(now),this.calibration)
    const backup = this.mode === 'auto' ? this.auto.poll(now)
      : this.mode === 'gyro' ? this.gyro.poll(now) ?? this.auto.poll(now)
      : this.canPoint || this.pointer.active ? this.pointer.poll(now)
      : this.gyro.poll(now) ?? this.auto.poll(now)
    return this.pipeline.sample(now,center,[],backup)
  }
}
