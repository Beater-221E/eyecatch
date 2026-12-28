import { estimateHeadBearing, type Calibration, type EyeSource } from './eye-source.ts'
import type { EyeSample } from '../core/types.ts'

export class MediaPipeEye implements EyeSource {
  private video = document.createElement('video')
  private stream?: MediaStream
  private worker?: Worker
  private generation = 0
  private lastFrame = -1
  private lastCapture = -Infinity
  private adaptiveEnabled = false
  private anchor?: EyeSample | null
  private stillSince = Infinity
  private submitted = 0
  private videoCallback?: number
  private result: EyeSample | null = null
  private cal!: Calibration
  private ready = false
  private busy = false
  latency = 0
  get dimensions() {
    return this.ready ? { widthPx:this.video.videoWidth, heightPx:this.video.videoHeight } : null
  }
  onError = (_message: string) => {}
  onReady = () => {}

  get adaptive() { return this.adaptiveEnabled }
  set adaptive(enabled: boolean) {
    this.adaptiveEnabled = enabled
    this.resetCadence()
  }
  private resetCadence() {
    this.anchor = undefined
    this.stillSince = Infinity
  }
  private observe(sample: EyeSample | null, time: number) {
    // Keep a fixed reference so a slow pan still accumulates enough travel.
    // 3 mm on the 500 mm bearing plane tolerates about 0.34° landmark jitter.
    const a = this.anchor
    if (a === undefined || !!a !== !!sample ||
        (a && sample && Math.hypot(sample.p[0]-a.p[0], sample.p[1]-a.p[1]) >= 3)) {
      this.anchor = sample
      this.stillSince = time
    }
  }

  async start(cal: Calibration) {
    this.stop()
    const current = this.generation
    this.cal = cal
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Error('请通过 HTTPS 或本机地址打开摄像头')
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode:'user',width:{ideal:640},height:{ideal:480},frameRate:{ideal:30,max:30} }, audio:false
      })
      if (this.generation !== current) {
        stream.getTracks().forEach(t => t.stop())
        return
      }
      this.stream = stream
      stream.getVideoTracks()[0].onended = () => this.fail(current,'摄像头已断开')
      this.video.srcObject = stream
      this.video.muted = this.video.playsInline = true
      await this.video.play()
      if (this.generation !== current) return
      this.worker = new Worker('/face-worker.js')
      this.worker.onerror = () => this.fail(current,'加载眼位模型失败')
      this.worker.onmessage = ({data}) => {
        if (this.generation !== current) return
        if (data.error) return this.fail(current,'本地眼位识别不可用')
        if (data.ready) {
          this.ready = true
          if (typeof this.video.requestVideoFrameCallback === 'function')
            this.videoCallback = this.video.requestVideoFrameCallback(this.onVideoFrame)
          this.onReady()
          return
        }
        this.busy = false
        this.latency = performance.now()-this.submitted
        this.result = data.points ? estimateHeadBearing(
          data.points, this.video.videoWidth, this.video.videoHeight, this.cal, data.time
        ) : null
        if (this.adaptive) this.observe(this.result, data.time)
      }
      this.worker.postMessage({init:true})
    } catch (err) {
      if (current !== this.generation) return
      this.stop()
      if (err instanceof DOMException) throw Error(err.name === 'NotAllowedError' ? '摄像头权限被拒绝' : '无法打开摄像头')
      throw err
    }
  }
  setCalibration(cal: Calibration) {
    this.cal = cal
    this.result = null
    this.resetCadence()
  }
  private fail(generation: number, reason: string) {
    if (generation !== this.generation) return
    this.stop()
    this.onError(reason)
  }
  stop() {
    this.generation++
    if (this.videoCallback !== undefined) this.video.cancelVideoFrameCallback(this.videoCallback)
    this.videoCallback = undefined
    this.stream?.getTracks().forEach(t=>t.stop())
    this.worker?.terminate()
    this.worker = this.stream = undefined
    this.video.srcObject = this.result = null
    this.ready = this.busy = false
    this.lastFrame = -1
    this.lastCapture = -Infinity
    this.resetCadence()
    this.latency = 0
  }
  // Sample once per decoded video frame, independently of the monitor's refresh rate.
  private onVideoFrame = (now: number, frame: VideoFrameCallbackMetadata) => {
    if (!this.ready) return
    this.videoCallback = this.video.requestVideoFrameCallback(this.onVideoFrame)
    const t = frame.captureTime ?? frame.presentationTime
    this.submit(t > 0 && t <= now && now-t < 250 ? t : now,frame.mediaTime)
  }
  private submit(time: number, frameTime: number) {
    if (this.busy || this.video.readyState < 2 || frameTime === this.lastFrame || time <= this.lastCapture) return
    // Skip before bitmap creation and inference. Leave room for video timestamp jitter.
    if (this.adaptive) {
      const gap = time - this.lastCapture
      if (gap > 250) this.resetCadence()
      if (this.lastCapture - this.stillSince >= 1200 && gap < 1000/15 - 8) return
    }
    const current = this.generation
    this.lastFrame = frameTime
    this.lastCapture = time
    this.submitted = performance.now()
    this.busy = true
    Promise.resolve().then(()=>createImageBitmap(this.video)).then(frame => {
      if (this.generation !== current) return frame.close()
      this.worker!.postMessage({ frame,time },[frame])
    }).catch(()=>this.fail(current,'无法读取摄像头画面'))
  }
  poll(now: number): EyeSample | null {
    if (!this.ready) return null
    if (this.videoCallback === undefined && now-this.lastCapture >= 1000/30-1)
      this.submit(now,this.video.currentTime)
    // A worker message can arrive after the browser timestamped this paint.
    if (this.result && this.result.tMs > now) return null
    const sample = this.result
    this.result = null
    return sample
  }
}
