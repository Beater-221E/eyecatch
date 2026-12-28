import {Euler,Matrix4,Quaternion,Vector3,type PerspectiveCamera} from 'three'
import type {Vec3} from '../core/types.ts'

export type Angles={yaw:number,pitch:number}
const rad=Math.PI/180

// Leave small movements linear. Approach the end of the usable portrait
// range continuously rather than clipping or letting a tangent change sign.
function limit(angle:number,start:number,end:number) {
  const a=Math.abs(angle)/rad
  if(a<=start) return angle
  return Math.sign(angle)*rad*(start+(end-start)*Math.tanh((a-start)/(end-start)))
}
export function viewAngles({yaw,pitch}:Angles):Angles {
  return {yaw:limit(yaw,30,52),pitch:limit(pitch,14,26)}
}

// Project a screen point onto the common film, in world units. In particular,
// the distance of a folded panel never changes the portrait's scale.
export function filmPoint([x,y,z]:Vec3,[cx,cy,d]:Vec3) {
  const k=d/(d-z)
  return {x:cx+(x-cx)*k,y:cy+(y-cy)*k}
}

/**
 * The calibrated physical screens specify how to sample one continuous image.
 * The virtual camera which produces that image travels on a sphere. Rotating
 * the camera separately towards each panel would create different sightlines
 * for the exact same pixel on a hinge.
 */
export function portraitCamera() {
  const eye=new Vector3(),turn=new Quaternion(),base=new Quaternion()
  const rotation=new Euler(0,0,0,'YXZ')
  const panel=new Matrix4(),shift=new Matrix4()
  let seat:Vec3=[0,0,500]
  function orbit(focus:Vector3,neutral:Vec3,{yaw,pitch}:Angles) {
    seat=neutral
    eye.set(0,0,neutral[2]).sub(focus)
    const heading=Math.atan2(eye.x,eye.z)
    const elevation=Math.atan2(eye.y,Math.hypot(eye.x,eye.z))
    base.setFromEuler(rotation.set(-elevation,heading,0,'YXZ')).invert()
    turn.setFromEuler(rotation.set(-elevation-pitch,heading+yaw,0,'YXZ')).multiply(base)
    eye.applyQuaternion(turn).add(focus)
  }
  // Fold the physical panel basis into the projection. The shader's camera
  // position and view transform now describe just the real virtual camera.
  function startPanel(camera:PerspectiveCamera,physicalEye:Vec3=seat) {
    seat=physicalEye
    panel.copy(camera.projectionMatrix)
      .multiply(shift.makeRotationFromQuaternion(camera.quaternion).transpose())
  }
  function aim(camera:PerspectiveCamera,x:number,y:number) {
    // Map centred film rays to physical panel rays before the off-axis divide.
    // Translating NDC after division would break this for oblique panels.
    shift.identity()
    shift.elements[8]=(seat[0]-x)/seat[2]
    shift.elements[9]=(seat[1]-y)/seat[2]
    camera.projectionMatrix.multiplyMatrices(panel,shift)
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    camera.updateMatrixWorld(true)
  }
  return {orbit,startPanel,
    portrait(camera:PerspectiveCamera,anchor:{x:number,y:number}) {
      camera.position.copy(eye)
      camera.quaternion.copy(turn)
      aim(camera,anchor.x,anchor.y)
    },
    background(camera:PerspectiveCamera,viewer:Vec3) {
      // Keep the room independent of portrait dragging. Apply the moving
      // sightline to the backdrop before resampling the calibrated displays.
      camera.position.set(...viewer)
      camera.quaternion.identity()
      aim(camera,viewer[0],viewer[1])
    }
  }
}
