import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import type {Entry,Host,Kind,Model} from '../src/desktop/bridge.ts'
import {models,migrateFolderIds} from '../src/desktop/library.ts'

function id(kind:Kind,name:string) {
  return kind+'-'+createHash('sha256').update(name.toUpperCase()).digest('hex').slice(0,24)
}
function folder(kind:Kind,name:string,...entries:string[]):Entry {
  return {kind,name,id:id(kind,name),ext:entries[0].split('.').pop()!,file:name+'.zip',revision:'1',entries}
}
const pmx=folder('model','初音未来 V6 · PMX','HBS Hatsune Miku V6.pmx','HBS Hatsune Miku V6 - Face 2.pmx')
const still=folder('model','初音未来 V6 · 静态','hbs-v6.glb')
const vrm=folder('model','茶味式 · VRM','performer.vrm')
const dance=folder('motion','ビビデバ','bibideba.vmd')
const preset=folder('preset','晨光','preset.json')
const host={catalog:[pmx,still,vrm,dance,preset],hbs:true,dance:true,vrm:true} as Host

test('one entry per folder, even with two PMX versions or old host flags',()=>{
  assert.deepEqual(models(host),[pmx,still,vrm].map(item=>[item.id,item.name]))
  assert.deepEqual(models({...host,catalog:[]}),[])
})
test('2.0 users retain their model, linked performance and preset after moving into folders',async()=>{
  for(const [file,model] of [['hbs-v6.glb',still],['hbs-v6.zip',pmx],['performer.vrm',vrm]] as const) {
    const p={model:id('model',file) as Model,motion:0,performanceId:id('motion','bibideba.vmd'),presetId:id('preset','晨光.json')}
    await migrateFolderIds(host,p)
    assert.deepEqual(p,{model:model.id,motion:0,performanceId:dance.id,presetId:preset.id})
    await migrateFolderIds(host,p)
    assert.equal(p.model,model.id)
  }
})
test('an explicitly chosen folder is never replaced by a legacy name match',async()=>{
  const other=folder('model','第二个角色','performer.vrm')
  const p={model:other.id as Model,motion:-1}
  await migrateFolderIds({...host,catalog:[...host.catalog!,other]},p)
  assert.deepEqual(p,{model:other.id,motion:-1})
})
