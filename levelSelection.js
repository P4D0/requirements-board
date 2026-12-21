import {AllSelection,Selection,SelectionRange,TextSelection} from '@tiptap/pm/state'
import {Fragment,Slice} from '@tiptap/pm/model'
import {Decoration,DecorationSet} from '@tiptap/pm/view'

// A native range would also select descendants between two siblings.
export class LevelSelection extends Selection {
 constructor(doc,blocks){
  const ranges=blocks.map(({start,end})=>new SelectionRange(doc.resolve(start),doc.resolve(end)))
  super(ranges[0].$from,ranges.at(-1).$to,ranges)
  this.visible=false
 }
 eq(other){
  return other instanceof LevelSelection&&this.ranges.length===other.ranges.length&&
   this.ranges.every((r,i)=>r.$from.pos===other.ranges[i].$from.pos&&r.$to.pos===other.ranges[i].$to.pos)
 }
 map(doc,mapping){
  const blocks=this.ranges.map(r=>({start:mapping.map(r.$from.pos),end:mapping.map(r.$to.pos,-1)}))
  if(blocks.some(b=>b.start>b.end||!doc.resolve(b.start).parent.isTextblock))
   return Selection.near(doc.resolve(blocks[0].start))
  return new LevelSelection(doc,blocks)
 }
 content(){
  return new Slice(Fragment.fromArray(this.ranges.map(r=>r.$from.parent)),0,0)
 }
 toJSON(){
  return {type:'listLevel',blocks:this.ranges.map(r=>({start:r.$from.pos,end:r.$to.pos}))}
 }
 static fromJSON(doc,json){return new LevelSelection(doc,json.blocks)}
}
Selection.jsonID('listLevel',LevelSelection)

export function levelDecorations({doc,selection}){
 if(!(selection instanceof LevelSelection))return null
 return DecorationSet.create(doc,selection.ranges.map(({$from,$to})=>
  Decoration.inline($from.pos,$to.pos,{class:'selectedLevel'})))
}

const selectableList=node=>['orderedList','taskList'].includes(node.type.name)
const previous=new WeakMap()
export function selectLevel(view,event){
 if(event.key.toLowerCase()!=='a'||!(event.metaKey||event.ctrlKey)||event.shiftKey||event.altKey||event.isComposing)return false
 const {doc,selection,tr}=view.state
 const {$head}=selection
 let next
 if(previous.get(view)!==selection&&!(selection instanceof AllSelection||selection instanceof LevelSelection)){
  let depth=$head.depth-1
  while(depth>0&&!['listItem','taskItem'].includes($head.node(depth).type.name))depth--
  if(depth>1&&selectableList($head.node(depth-1))){
   const list=$head.node(depth-1),parent=$head.node(depth-2)
   const index=$head.index(depth-2),indent=$head.node(depth).attrs.indent
   // Switching markers splits one level into adjacent ordered and task lists.
   let first=index,last=index
   while(first>0&&selectableList(parent.child(first-1)))first--
   while(last+1<parent.childCount&&selectableList(parent.child(last+1)))last++
   const blocks=[]
   let gap=false
   parent.forEach((run,pos,i)=>{
    if(i<first||i>last||run.attrs.indent!==list.attrs.indent)return
    if(run.type===list.type&&(run.attrs.type||'1')!==(list.attrs.type||'1'))return
    const base=$head.start(depth-2)+pos+1
    run.forEach((item,offset)=>{
     if(item.attrs.indent!==indent)return
     item.forEach((block,inner)=>{
      if(!block.isTextblock)return
      const start=base+offset+inner+2
      if(blocks.length&&start!==blocks.at(-1).end+4)gap=true
      blocks.push({start,end:start+block.content.size})
     })
    })
   })
   if(blocks.length)next=gap?new LevelSelection(doc,blocks):TextSelection.create(doc,blocks[0].start,blocks.at(-1).end)
  }
 }
 event.preventDefault()
 view.dispatch(tr.setSelection(next||new AllSelection(doc)))
 previous.set(view,view.state.selection)
 return true
}
