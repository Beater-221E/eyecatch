import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Cadence,refreshRate} from '../src/desktop/cadence.ts'

test('refresh follows participating displays, including mixed rates and legacy settings',()=>{
  assert.equal(refreshRate([{hz:120},{hz:144}]),120)
  assert.equal(refreshRate([{hz:59.94},{hz:120}],120),59.94)
  assert.equal(refreshRate([{hz:120}],15),15)
  assert.equal(refreshRate([{hz:120},{}]),60)
  assert.equal(refreshRate([{hz:144}],120),120)
  assert.equal(refreshRate([{hz:144}],'system'),144)
})
test('the shared frame clock stays within one frame over eight simulated hours per rate',()=>{
  for(const [hz,limit] of [[120,30],[120,60],[120,120],[144,120],[59.94,30],[165,165]]) {
    const clock=new Cadence()
    clock.set(limit)
    const seconds=8*3600
    let frames=0
    for(let i=0;i<Math.round(hz*seconds);i++) if(clock.due(i*1000/hz)) frames++
    assert.ok(Math.abs(frames-seconds*limit)<=1,JSON.stringify({hz,limit,frames}))
  }
})
test('redraw is immediate and long sleeps never result in a burst of frames',()=>{
  const clock=new Cadence()
  assert.ok(clock.due(0))
  assert.ok(!clock.due(10))
  assert.ok(clock.due(11,true))
  assert.ok(clock.delay(12,120)>15)
  assert.ok(clock.due(1000000))
  assert.ok(!clock.due(1000002))
})
