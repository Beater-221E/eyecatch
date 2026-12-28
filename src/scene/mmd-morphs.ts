import {BufferAttribute,Mesh,type BufferGeometry} from 'three'

// MMDLoader expands each expression to a copy of every vertex. Keep only
// changed float *bits* while the clip has no expression tracks. The dictionary,
// influences and baked pose indices keep their original numbering throughout.
type Target=NonNullable<BufferGeometry['morphAttributes']['position']>[number]
type Packed=Target|{name:string,edits:Uint32Array}

function words(attr:BufferAttribute) {
  const a=attr.array
  return new Uint32Array(a.buffer,a.byteOffset,a.length)
}

function pack(base:Uint32Array,target:Target):Packed {
  if(!(target instanceof BufferAttribute) || !(target.array instanceof Float32Array) ||
      target.itemSize!==3 || target.normalized || target.array.length!==base.length) return target
  const value=words(target)
  let count=0
  for(let i=0;i<value.length;i++) if(value[i]!==base[i]) count++
  if(count*2>=value.length) return target
  const edits=new Uint32Array(count*2)
  for(let i=0,j=0;i<value.length;i++) if(value[i]!==base[i]) {
    edits[j++]=i
    edits[j++]=value[i]
  }
  return {name:target.name,edits}
}

export function deferMmdMorphs(mesh:Mesh<BufferGeometry>) {
  const geometry=mesh.geometry,attrs=geometry.morphAttributes
  const base=geometry.getAttribute('position')
  if(!attrs.position?.length || geometry.morphTargetsRelative || attrs.color || attrs.normal ||
      !(base instanceof BufferAttribute) || !(base.array instanceof Float32Array) ||
      base.itemSize!==3 || base.normalized) return
  const rest=words(base)
  let packed:Packed[]=[]
  function setActive(active:boolean) {
    if(active===!!attrs.position) return
    if(active) {
      attrs.position=packed.map(target=>{
        if(!('edits' in target)) return target
        const attr=base.clone()
        attr.name=target.name
        const out=words(attr)
        const {edits}=target
        for(let i=0;i<edits.length;i+=2) out[edits[i]]=edits[i+1]
        return attr
      })
      packed=[]
    } else {
      packed=attrs.position!.map(target=>pack(rest,target))
      // Three caches a float texture per geometry. The HBS contour has its
      // own geometry but shares the morph attributes with the skinned mesh.
      mesh.traverse(node=>{
        if(node instanceof Mesh && node.geometry.morphAttributes===attrs) node.geometry.dispose()
      })
      delete attrs.position
    }
  }
  setActive(false)
  return setActive
}
