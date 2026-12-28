import { Euler } from 'three'

const angle=Math.PI/180
const flexion={人:[7,12,5],中:[10,16,7],薬:[12,19,9],小:[15,22,10]}

// Static display and the unanimated PMX share the same relaxed resting pose.
/** @param {string} name */
export function restRotation(name) {
  const sign=name.startsWith('左') ? 1 : -1
  const part=name.slice(1)
  if(part==='腕') return new Euler(-3*angle,0,-sign*31*angle)
  if(part==='ひじ') return new Euler(-8*angle,0,-sign*5*angle)
  if(part==='手首') return new Euler(4*angle,0,-sign*14*angle)
  const finger=/^([人中薬小])指([１２３])$/.exec(part)
  if(finger) {
    const degrees=flexion[finger[1]]['１２３'.indexOf(finger[2])]
    return new Euler(0,0,-sign*degrees*angle)
  }
}
