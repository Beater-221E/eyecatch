// Percentage of the viewing area, measured from its centre. Positive Y is up.
export type Position = {x:number,y:number}
export const centered:Position={x:0,y:0}
export function isPosition(value:unknown):value is Position {
  if(!value || typeof value!=='object') return false
  const {x,y}=value as Position
  return [x,y].every(n=>Number.isFinite(n) && Math.abs(n)<=50)
}
export function boundedPosition(x:number,y:number):Position {
  const limit=(v:number)=>Math.min(50,Math.max(-50,Math.round(v*10)/10))
  return {x:limit(x),y:limit(y)}
}
