import { Euler, MathUtils, Quaternion, type AnimationAction, type AnimationMixer } from 'three'
import type { VRM } from '@pixiv/three-vrm'

const tau = Math.PI * 2
const angles = new Euler()
const target = new Quaternion()
const open = new Quaternion()
const smooth = MathUtils.smoothstep

// The mixer skips writing constant tracks. Restore the normalized pose after
// transfer to the visible skeleton so gestures never accumulate across frames.
export function gesturePose(vrm: VRM) {
  const rotations = Object.values(vrm.humanoid.normalizedHumanBones)
    .map(({node})=>({rotation:node.quaternion,saved:new Quaternion()}))
  return {
    save() { for (const q of rotations) q.saved.copy(q.rotation) },
    restore() { for (const q of rotations) q.rotation.copy(q.saved) }
  }
}

// Add a greeting and alternating arm accents to the three retargeted clips.
// Normalized arm axes are mirrored in the T-pose. The fingers open as the
// forearm rises, with their relative local rotations restored by the mixer.
function arm(vrm: VRM, side: 'left'|'right', amount: number, swing: number, lift: number) {
  if (amount <= 0) return
  const sign = side === 'left' ? 1 : -1
  const bones = vrm.humanoid
  const upper = bones.getNormalizedBoneNode(`${side}UpperArm`)
  const lower = bones.getNormalizedBoneNode(`${side}LowerArm`)
  const hand = bones.getNormalizedBoneNode(`${side}Hand`)
  if (!upper || !lower || !hand) return
  const front = vrm.meta.metaVersion === '1' ? 1 : -1
  angles.set(0,-front*sign*(.47+.12*swing),sign*(-.34+.32*lift),'YXZ')
  upper.quaternion.slerp(target.setFromEuler(angles),amount)
  angles.set(0,-sign*front*.13,sign*(1.54+.23*swing-.57*lift),'YXZ')
  lower.quaternion.slerp(target.setFromEuler(angles),amount)
  angles.set(-front*1.3,0,sign*(.36+.32*swing),'ZYX')
  hand.quaternion.slerp(target.setFromEuler(angles),amount)
  for (const finger of hand.children) {
    if (finger.name.toLowerCase().includes('thumb')) continue
    finger.traverse(joint=>joint.quaternion.slerp(open,amount*.94))
  }
}

// Evaluate the sequence from absolute seconds. No timers or accumulated phase
// drift when switching screens, pausing, or reconnecting a follower.
export function playShow(vrm: VRM, mixer: AnimationMixer, actions: AnimationAction[], seconds: number,
  pose: ReturnType<typeof gesturePose>) {
  const t = Math.min(seconds,16-.00001)
  const idle = 1-smooth(t,1.9,2.65)+smooth(t,15.25,16)
  const talk = smooth(t,7.45,8.1)-smooth(t,10.25,10.95)
  const weights = [1-idle-talk,idle,talk]
  actions.forEach((action,i)=>{
    const duration = action.getClip().duration
    // Only the idle clip straddles the 16 s seam.
    action.time = MathUtils.euclideanModulo(i === 1 && t > 8 ? t-16 : t,duration)
    action.setEffectiveWeight(weights[i])
  })
  mixer.update(0)
  pose.save()
  const greet = 1-smooth(t,1.55,2.22)+smooth(t,15.4,16)
  const left = smooth(t,3.82,4.23)-smooth(t,4.94,5.4)
  const right = smooth(t,5.38,5.82)-smooth(t,6.6,7.15)
  const both = smooth(t,12.65,13.28)-smooth(t,14.6,15.22)
  const wave = Math.sin(tau*2*t)
  const lift = .8+.2*Math.cos(tau*2*t)
  arm(vrm,'left',greet+left+both,wave,greet ? 0 : lift)
  arm(vrm,'right',right+both,-wave,lift)
  const head = vrm.humanoid.getNormalizedBoneNode('head')
  if (head) head.rotateZ(.115*greet-.08*both)
  vrm.expressionManager?.setValue('happy',.1+.33*greet+.28*both)
}
