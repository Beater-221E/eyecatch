import type { EyeSample, Vec3 } from '../core/types.ts'
import { add, bearingPlane, cameraGain, clamp, scale, subtract, type Calibration } from './eye-source.ts'

const zero: Vec3 = [0,0,0]
const length = (p: Vec3) => Math.hypot(...p)
const mix = (a: Vec3, b: Vec3, k: number) => add(a, scale(subtract(b,a), k))

// Use the reference plane's small-angle scale so the existing velocity and
// viewer-switch thresholds have the same sensitivity near the lens axis.
const unitsPerRad = bearingPlane[2]
function angularSample(input: EyeSample | null): EyeSample[] {
  if (!input || !input.p.every(Number.isFinite) || input.p[2] <= 0) return []
  const [x,y,z] = input.p
  const yaw = Math.atan2(x,z), pitch = Math.atan2(y,Math.hypot(x,z))
  return [{...input,p:[yaw*unitsPerRad,pitch*unitsPerRad,0]}]
}

// Fade out jitter around the calibrated neutral direction. No sliding offset
// remains after returning from either side. Larger movements retain 1:1 angles.
function angularDeadband(target: Vec3, radius: number) {
  if (!radius) return target
  const k = clamp((length(target)-radius)/(2*radius),0,1)
  return scale(target,k*k*(3-2*k))
}

class OneEuro {
  filtered: Vec3
  previous: Vec3
  velocity: Vec3 = zero
  private displayed: Vec3
  private intermediate: Vec3
  private motion: Vec3 = zero
  t: number
  constructor(p: Vec3, t: number) {
    this.filtered = this.previous = this.displayed = this.intermediate = p
    this.t = t
  }
  update(p: Vec3, t: number, smoothing?: number) {
    if (t <= this.t) return
    const dt = (t-this.t)/1000
    const alpha = (hz: number) => 1 / (1+1/(2*Math.PI*hz*dt))
    const derivative = scale(subtract(p,this.previous), 1/dt)
    this.velocity = mix(this.velocity, derivative, alpha(smoothing === undefined ? 1.5 : 2.5))
    if (smoothing === undefined) {
      this.filtered = mix(this.filtered, p, alpha(1.6 + .012*length(this.velocity)))
    } else {
      // Keep any depth noise from opening the X/Y filter.
      const [vx,vy,vz] = this.velocity
      const base = 3.4 - 2.55*smoothing
      const xy = alpha(base + Math.min(7,.017*Math.hypot(vx,vy)))
      const z = alpha(.55*base + Math.min(5,.009*Math.max(0,Math.abs(vz)-30)))
      const delta = subtract(p,this.filtered)
      this.filtered = add(this.filtered,[delta[0]*xy,delta[1]*xy,delta[2]*z])
      // Limit prediction as the filtered motion slows or reverses.
      const forward = (v: number, dv: number) => v*dv > 0 ? clamp(v,-1.15*Math.abs(dv),1.15*Math.abs(dv)) : 0
      this.motion = [forward(vx,delta[0]*xy/dt),forward(vy,delta[1]*xy/dt),.5*forward(vz,delta[2]*z/dt)]
    }
    this.previous = p
    this.t = t
  }
  predict(now: number, elapsed: number, smoothing?: number) {
    const age = Math.max(0,now-this.t)
    if (smoothing === undefined) {
      return add(this.filtered,scale(this.velocity,Math.min(.04,28/Math.max(1,length(this.velocity)))))
    }
    // Advance on every display frame. Bound the horizon without ever running it backwards.
    if (age >= 150) return this.displayed
    const [vx,vy,vz] = this.motion
    const horizon = Math.min((age+12)/1000,.08)
    const lead = Math.min(horizon,15/Math.max(1,Math.hypot(vx,vy)))
    const goal = add(this.filtered,[vx*lead,vy*lead,clamp(vz*horizon,-6,6)])
    // Exact critically damped step for the time elapsed since the last render.
    const u = elapsed/(9 + 19*smoothing)
    const decay = Math.exp(-u)
    this.displayed = add(mix(this.displayed,goal,1-decay),scale(subtract(this.intermediate,goal),u*decay))
    this.intermediate = mix(this.intermediate,goal,1-decay)
    return this.displayed
  }
}

/** Keep the current viewer across low-confidence frames and brief identity jumps. */
export class PrimaryViewer {
  last?: EyeSample
  private challenger?: EyeSample
  private since = 0
  select(candidates: EyeSample[]) {
    const prev = this.last
    const valid = candidates.filter(c => c.confidence >= .5 && c.p.every(Number.isFinite))
    const distance = (c: EyeSample) => prev ? length(subtract(prev.p,c.p)) : 0
    const score = (c: EyeSample) => c.confidence - Math.min(.65, distance(c)/400)
    const best = valid.sort((a,b)=>score(b)-score(a))[0]
    if (!best || (prev && best.tMs <= prev.tMs)) return null
    if (prev && distance(best) > 55 + Math.min(70, (best.tMs-prev.tMs)*.85)) {
      if (!this.challenger || length(subtract(best.p,this.challenger.p)) > 60 ||
          best.tMs-this.challenger.tMs > 200) this.since = best.tMs
      this.challenger = best
      if (best.tMs-this.since < 360 || best.confidence < .7) return null
    }
    this.challenger = undefined
    this.last = best
    return best
  }
}

export class EyePipeline {
  private primary = new PrimaryViewer()
  private origin?: Vec3
  private stable?: Vec3
  private filter?: OneEuro
  private previous?: EyeSample
  private lastRender = 0
  private blendFrom?: Vec3
  private blendStart = 0
  tracking = false
  holding = false
  smoothing = .6

  reset() {
    this.primary = new PrimaryViewer()
    this.origin = this.filter = this.stable = undefined
    this.holding = this.tracking = false
  }

  sampleBearing(now:number, center:Vec3, input:EyeSample|null, cal:Calibration):EyeSample {
    // Filter in a common angular reference frame. A change of viewing distance
    // rescales the same ray without creating a new movement or changing zero.
    const sample=this.sample(now,bearingPlane,input?[input]:[],
      {source:'pointer',p:bearingPlane,confidence:1,tMs:now},cal.autoCenter,cal.deadbandDeg,cameraGain(cal.gain))
    const [x,y]=sample.p, k=center[2]/bearingPlane[2]
    const [cx,cy]=cal.autoCenter ? center : cal.cameraAnchorMm
    return {...sample,source:'camera',p:[clamp(cx+x*k,-600,600),clamp(cy+y*k,-1200,1200),center[2]]}
  }

  sampleAngles(now: number, input: EyeSample | null, cal: Calibration) {
    // Convert both rays before zeroing. A difference of tangents would
    // overstate the angle whenever the neutral seat is off the optical axis.
    const sample = this.process(now,zero,angularSample(input),
      {source:'pointer',p:zero,confidence:1,tMs:now},cal.autoCenter,cal.deadbandDeg,cameraGain(cal.gain),true)
    return {yaw:sample.p[0]/unitsPerRad,pitch:sample.p[1]/unitsPerRad}
  }

  get neutralAngles() {
    const [x,y]=this.origin??zero
    return {yaw:x/unitsPerRad,pitch:y/unitsPerRad}
  }

  sample(now: number, center: Vec3, cameras: EyeSample[], fallback: EyeSample, autoCenter = true,
    deadbandDeg?:number, gain=1): EyeSample {
    return this.process(now,center,cameras,fallback,autoCenter,deadbandDeg,gain,false)
  }

  private process(now: number, center: Vec3, cameras: EyeSample[], fallback: EyeSample, autoCenter: boolean,
    deadbandDeg: number | undefined, gain: number, angular: boolean): EyeSample {
    if (this.primary.last && now - this.primary.last.tMs > 15000) this.reset()
    const wasHolding = this.holding
    const fresh = this.primary.select(cameras.filter(c => now-c.tMs < 300 && now >= c.tMs))
    const last = this.primary.last
    // In bearing mode a profile view can briefly hide one side of the head.
    // Hold that view instead of handing control to the pointer or auto motion.
    this.tracking = !!last && now-last.tMs <= (deadbandDeg===undefined ? 1000 : 15000)
    this.holding = this.tracking && !!last && now-last.tMs > 150
    const input = this.tracking && last ? last : fallback
    if (fresh && !this.origin) this.origin = fresh.p
    if (angular && this.holding && this.previous?.source === 'camera') {
      this.lastRender = now
      return this.previous
    }
    // Filter measured displacement only. A fold or resized layout moves the
    // reference frame immediately and must not be mistaken for head velocity.
    const relative = !this.tracking || autoCenter
    let target = this.tracking
      ? autoCenter && this.origin ? subtract(input.p,this.origin) : input.p
      : subtract(input.p,center)
    if (angular && this.tracking && deadbandDeg !== undefined) {
      const neutral = autoCenter ? zero : this.origin ?? zero
      target = add(neutral,angularDeadband(subtract(target,neutral),deadbandDeg*Math.PI/180*unitsPerRad))
    } else if(this.tracking && deadbandDeg!==undefined) {
      // Sliding radial dead band works at every resting angle, including off-centre.
      const held=this.stable??target
      const radius=bearingPlane[2]*Math.tan(deadbandDeg*Math.PI/180)
      const delta=subtract(target,held), span=length(delta)
      this.stable=target=span>radius ? add(held,scale(delta,1-radius/span)) : held
    }
    const elapsed = Math.max(0,now-this.lastRender)
    const stale = elapsed > 500
    const switched = this.previous?.source !== input.source
    const smoothing = this.tracking ? this.smoothing : undefined
    // Resume from the displayed angle after a dropped burst, without injecting
    // the displacement over the missing frames into the velocity predictor.
    const gap = this.filter ? input.tMs-this.filter.t : 0
    const reacquired = this.tracking && (angular ? wasHolding || gap > 150 : gap > 250)
    if (!this.filter || switched || reacquired || (stale && !this.holding)) {
      this.filter = new OneEuro(target,input.tMs)
      // When the browser throttles rendering past the entire blend duration,
      // restarting from the previous pose on every tick would freeze the view.
      const resume = angular && reacquired && !this.blendFrom
      this.blendFrom = stale && !resume ? undefined : this.previous?.p
      this.blendStart = now
    } else this.filter.update(target, input.tMs, smoothing)
    let p = this.filter.predict(now,elapsed,smoothing)
    // Amplify only accepted, smoothed travel. Keep the initial pose (including
    // absolute calibration) and the motion / identity thresholds independent of gain.
    if(this.tracking && this.origin && gain!==1) {
      const [x,y]=autoCenter ? zero : this.origin
      p=[x+(p[0]-x)*gain,y+(p[1]-y)*gain,p[2]]
    }
    if (relative) p = add(center,p)
    if (this.blendFrom) {
      const k = clamp((now-this.blendStart)/(angular ? 180 : 360),0,1)
      p = mix(this.blendFrom,p,k*k*(3-2*k))
      if (k === 1) this.blendFrom = undefined
    }
    if (!angular) p = [clamp(p[0],-600,600),clamp(p[1],-1200,1200),clamp(p[2],40,2000)]
    this.lastRender = now
    this.previous = { ...input, p, confidence: this.holding ? Math.max(0,1-(now-input.tMs)/1000) : input.confidence }
    return this.previous
  }
}
