import {sinkListItem} from '@tiptap/pm/schema-list'
import {createChainableState} from '@tiptap/core'
import {TextSelection} from '@tiptap/pm/state'
import {DOMParser,Fragment} from '@tiptap/pm/model'

const isItem=node=>['listItem','taskItem'].includes(node.type.name)

// When a parent disappears, retain the former depth and marker of its blocks.
function detached(node,levels,orderedDepth){
 const attrs={...node.attrs,indent:(node.attrs.indent||0)+levels}
 if(node.type.name==='orderedList'){
  orderedDepth++
  attrs.type??=orderedDepth===1?'1':orderedDepth===2?'a':'i'
 }
 const children=node.isTextblock?node.content:Fragment.fromArray(
  node.content.content.map(child=>detached(child,0,orderedDepth)))
 return node.type.create(attrs,children,node.marks)
}

function lineAt($pos){
 const depth=$pos.depth-1
 if(depth<2||!isItem($pos.node(depth))||$pos.index(depth)!==0)return null
 const list=$pos.node(depth-1),item=$pos.node(depth)
 const index=$pos.index(depth-1)
 let orderedDepth=0
 for(let i=1;i<depth;i++)if($pos.node(i).type.name==='orderedList')orderedDepth++
 return {depth,list,item,index,orderedDepth,start:$pos.before(depth-1)}
}

// A full pasted list replaces an empty list row at its own depth. Inserting
// the blocks into its paragraph would leave an extra parent and marker.
export function pasteList(editor,source,contentType){
 const {selection,schema,tr}=editor.state
 const {$from,$to}=selection
 const line=lineAt($from)
 if(!line||line.item.childCount!==1||!$from.sameParent($to)||
    $from.parentOffset!==0||$to.parentOffset!==$to.parent.content.size)return false
 let parsed
 if(contentType==='html'){
  const template=document.createElement('template')
  template.innerHTML=source
  parsed=DOMParser.fromSchema(schema).parse(template.content)
 }else parsed=schema.nodeFromJSON(editor.markdown.parse(source))
 if(!['orderedList','bulletList','taskList'].includes(parsed.firstChild?.type.name))return false
 const {list,index,item,start}=line
 const blocks=parsed.content.content.slice()
 const indent=(list.attrs.indent||0)+(item.attrs.indent||0)
 if(indent)for(const [i,block] of blocks.entries()){
  if('indent' in block.attrs)blocks[i]=block.type.create({...block.attrs,indent:indent+block.attrs.indent},block.content,block.marks)
 }
 if(index)blocks.unshift(list.copy(list.content.cutByIndex(0,index)))
 const end=start+Fragment.fromArray(blocks).size
 if(index+1<list.childCount)blocks.push(list.copy(list.content.cutByIndex(index+1,list.childCount)))
 tr.replaceWith(start,start+list.nodeSize,blocks)
 tr.setSelection(TextSelection.near(tr.doc.resolve(end),-1))
 editor.view.dispatch(tr.scrollIntoView())
 return true
}

function replaceLine(tr,line,keep,blank=false){
 const {list,item,index,orderedDepth,start}=line
 const before=list.content.content.slice(0,index),after=list.content.content.slice(index+1)
 const tail=item.content.content.slice(1),blocks=[]
 let caret
 if(keep){
  before.push(item.copy(Fragment.from(item.firstChild)))
  caret=tr.selection.from
 }else if(blank&&before.length&&before.at(-1).childCount===1&&!before.at(-1).attrs.indent&&!item.attrs.indent){
  // An empty numbered row between a title and its sublist is redundant.
  const prev=before.pop()
  caret=start+1+Fragment.fromArray(before).size+prev.firstChild.nodeSize
  before.push(prev.copy(prev.content.append(Fragment.fromArray(tail))))
  tail.length=0
 }
 if(before.length)blocks.push(list.copy(Fragment.fromArray(before)))
 const boundary=start+(blocks[0]?.nodeSize||0)
 if(!keep&&(!blank||(!before.length&&!after.length&&!tail.length))){
  blocks.push(item.firstChild)
  caret=boundary+1
 }
 const levels=1+(item.attrs.indent||0)+(list.attrs.indent||0)
 for(const child of tail)blocks.push(detached(child,levels,orderedDepth))
 if(after.length)blocks.push(list.copy(Fragment.fromArray(after)))
 tr.replaceWith(start,start+list.nodeSize,blocks)
 tr.setSelection(caret!=null?TextSelection.create(tr.doc,caret):
  TextSelection.near(tr.doc.resolve(boundary),before.length?-1:1))
 return tr
}

// A task is a sibling of the numbered runs, never an extra marker inside a number.
function convertMarker(editor,line,beforeConvert){
 const {list,item,start,index,orderedDepth}=line
 const {selection,schema,tr}=editor.state
 const offset=selection.$from.parentOffset
 const paragraph=item.firstChild
 const prefix=paragraph.textBetween(0,offset,'','\uFFFC')
 const toTask=list.type.name==='orderedList'&&/^\[\] *$/.test(prefix)
 const number=list.type.name==='taskList'&&prefix.match(/^([1-9]\d{0,8})[.．]? *$/)
 if(!toTask&&!number)return false
 const blocks=[]
 if(index)blocks.push(list.copy(list.content.cutByIndex(0,index)))
 const cursor=start+(blocks[0]?.nodeSize||0)+3
 const content=[paragraph.cut(offset)]
 for(const child of item.content.content.slice(1))content.push(detached(child,0,orderedDepth))
 const itemType=toTask?schema.nodes.taskItem:schema.nodes.listItem
 const listType=toTask?schema.nodes.taskList:schema.nodes.orderedList
 const converted=itemType.create(item.attrs,content)
 const attrs={indent:list.attrs.indent}
 if(!toTask)attrs.start=Number(number[1])
 blocks.push(listType.create(attrs,converted))
 if(index+1<list.childCount)blocks.push(list.copy(list.content.cutByIndex(index+1,list.childCount)))
 tr.replaceWith(start,start+list.nodeSize,blocks)
 tr.setSelection(TextSelection.create(tr.doc,cursor))
 beforeConvert()
 editor.view.dispatch(tr)
 return true
}

export function listBoundary(editor,event,beforeConvert){
 const {selection,doc}=editor.state
 if(!selection.empty||event.isComposing||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey)return false
 const {$from}=selection
 let line=lineAt($from)
 if(!line)return false
 if(event.key===' '&&['orderedList','taskList'].includes(line.list.type.name)){
  const prefix=$from.parent.textBetween(0,$from.parentOffset,'','\uFFFC')
  if(/^#{1,6}$/.test(prefix)){
   const {schema,tr}=editor.state
   tr.delete($from.start(),$from.pos)
   tr.setNodeMarkup($from.before(),schema.nodes.heading,{...$from.parent.attrs,level:prefix.length})
   beforeConvert()
   editor.view.dispatch(tr)
   return true
  }
 }
 if(event.key==='Enter'||event.key===' '){
  if(convertMarker(editor,line,beforeConvert))return true
  if(event.key===' ')return false
 }
 const empty=!$from.parent.content.size
 if(event.key==='Delete'&&!empty&&$from.parentOffset===$from.parent.content.size){
  // Forward delete at the end of a title must not merge its first child.
  if(line.item.childCount>1)return true
  const next=line.list.maybeChild(line.index+1)
  if(!next)return line.depth>2
  if(next.firstChild.content.size||next.childCount===1)return false
  line=lineAt(doc.resolve($from.after(line.depth)+2))
 }else if(!((event.key==='Backspace'&&!$from.parentOffset)||
   (empty&&(event.key==='Enter'||event.key==='Delete'))))return false
 if(line.item.childCount===1)return false
 editor.view.dispatch(replaceLine(editor.state.tr,line,false,!line.item.firstChild.content.size))
 return true
}

// Lift one line, leaving the following siblings and deeper blocks at their
// original horizontal positions, even if the inner list isn't the last block.
function liftLine(tr,line){
 const {depth,list,item,index,orderedDepth}=line
 const {$from}=tr.selection
 const parent=$from.node(depth-2),at=$from.index(depth-2)
 const prefix=parent.content.content.slice(0,at)
 if(index)prefix.push(list.copy(list.content.cutByIndex(0,index)))
 const tail=[item.firstChild]
 for(const block of item.content.content.slice(1))
  tail.push(detached(block,1,orderedDepth))
 if(index+1<list.childCount)
  tail.push(list.copy(list.content.cutByIndex(index+1,list.childCount)))
 tail.push(...parent.content.content.slice(at+1))
 const left=parent.copy(Fragment.fromArray(prefix))
 const right=item.copy(Fragment.fromArray(tail))
 const outer=$from.node(depth-3)
 if(outer.type!==list.type){
  // Different markers cannot share a list. Split the outer run around
  // the lifted item so its own marker and checked state survive.
  const parentIndex=$from.index(depth-3),start=$from.before(depth-3)
  const before=outer.copy(outer.content.cutByIndex(0,parentIndex).append(Fragment.from(left)))
  const blocks=[before,list.copy(Fragment.from(right))]
  if(parentIndex+1<outer.childCount)
   blocks.push(outer.copy(outer.content.cutByIndex(parentIndex+1,outer.childCount)))
  tr.replaceWith(start,$from.after(depth-3),blocks)
  tr.setSelection(TextSelection.create(tr.doc,start+before.nodeSize+3+$from.parentOffset))
  return
 }
 const pos=$from.before(depth-2)
 tr.replaceWith(pos,$from.after(depth-2),[left,right])
 tr.setSelection(TextSelection.create(tr.doc,pos+left.nodeSize+2+$from.parentOffset))
}

// A detached list still has real indentation. Reduce it for this item only.
function liftDetached(tr,line){
 const {list,index,start,item,orderedDepth}=line
 const blocks=[]
 if(index)blocks.push(list.copy(list.content.cutByIndex(0,index)))
 const pos=start+(blocks[0]?.nodeSize||0)+3+tr.selection.$from.parentOffset
 const indent=list.attrs.indent-1
 const attrs={...list.attrs,indent}
 if(list.type.name==='orderedList'){
  attrs.type=indent+orderedDepth===1?'1':indent+orderedDepth===2?'a':'i'
  attrs.start=1
 }
 blocks.push(list.type.create(attrs,item.copy(Fragment.from(item.firstChild))))
 for(const child of item.content.content.slice(1))
  blocks.push(detached(child,indent+2,orderedDepth+indent+1))
 if(index+1<list.childCount)blocks.push(list.copy(list.content.cutByIndex(index+1,list.childCount)))
 tr.replaceWith(start,start+list.nodeSize,blocks)
 tr.setSelection(TextSelection.create(tr.doc,pos))
}

function moveLine(state,tr,outdent){
 const {$from}=tr.selection
 const line=lineAt($from)
 const depth=line?.depth??$from.depth
 if(!depth)return
 const node=$from.node(depth),level=node.attrs.indent||0
 const nested=line&&depth>2&&isItem($from.node(depth-2))
 if(outdent&&!level){
  if(line?.list.attrs.indent)return liftDetached(tr,line)
  if(nested)liftLine(tr,line)
  return
 }
 if(line&&node.childCount>1)replaceLine(tr,line,true)
 if(line&&!level&&line.index&&!line.list.child(line.index-1).attrs.indent){
  const current=createChainableState({state,transaction:tr})
  if(sinkListItem(node.type)(current,()=>{}))return
 }
 if('indent' in node.attrs)tr.setNodeAttribute($from.before(depth),'indent',level+(outdent?-1:1))
}

// List moves replace whole subtrees but preserve the order and text of blocks.
// Track both selection endpoints by block index so reverse selections survive too.
function textBlocks(doc){
 const result=[]
 doc.descendants((node,pos)=>{
  if(node.isTextblock){
   result.push({start:pos+1,end:pos+1+node.content.size})
   return false
  }
 })
 return result
}
export function indentLine(editor,outdent){
 const {state}=editor,{tr,selection}=state
 if(selection.empty){
  moveLine(state,tr,outdent)
 }else{
  let blocks=textBlocks(tr.doc)
  const first=blocks.findIndex(b=>b.end>=selection.from)
  const last=blocks.findLastIndex(b=>b.start<=selection.to)
  if(first<0||last<first)return
  const a=Math.max(0,selection.from-blocks[first].start)
  const b=Math.min(selection.to,blocks[last].end)-blocks[last].start
  for(let i=first;i<=last;i++){
   tr.setSelection(TextSelection.create(tr.doc,blocks[i].start))
   const steps=tr.steps.length
   moveLine(state,tr,outdent)
   if(tr.steps.slice(steps).some(step=>step.getMap().ranges.length))blocks=textBlocks(tr.doc)
  }
  const from=blocks[first].start+a,to=blocks[last].start+b
  tr.setSelection(selection.anchor>selection.head?TextSelection.create(tr.doc,to,from):TextSelection.create(tr.doc,from,to))
 }
 if(tr.docChanged)editor.view.dispatch(tr)
}
