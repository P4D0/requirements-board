import {Node} from '@tiptap/core'
import {NodeSelection} from '@tiptap/pm/state'

const localImage=/^data:image\/(png|jpeg|gif|webp);base64,/i
export const CellImage=Node.create({
 name:'cellImage',inline:true,group:'inline',atom:true,selectable:true,
 addAttributes(){
  return {src:{default:''},alt:{default:'图片'},indent:{default:0,
   parseHTML:el=>Math.max(0,parseInt(el.dataset.indent,10)||0)}}
 },
 parseHTML(){return [{tag:'img[src]',getAttrs:el=>localImage.test(el.getAttribute('src'))?{}:false}]},
 renderHTML({node}){
  const {src,alt,indent}=node.attrs
  if(!localImage.test(src))return ['span',{},'图片不可用']
  return ['img',{src,alt,draggable:'false','data-indent':indent,
   style:'--image-indent:'+(indent*24)+'px',title:'选中图片后按 Tab 缩进，Shift+Tab 减少缩进'}]
 },
 renderMarkdown(node){return node.attrs.alt||'图片'}
})

export function indentImage(view,back){
 const {selection,tr}=view.state
 if(selection.node?.type.name!=='cellImage')return false
 const {from,node}=selection
 const indent=Math.max(0,node.attrs.indent+(back?-1:1))
 if(indent!==node.attrs.indent){
  tr.setNodeAttribute(from,'indent',indent)
  view.dispatch(tr.setSelection(NodeSelection.create(tr.doc,from)))
 }
 return true
}

export async function insertImage(editor,file,table,notify){
 const {doc}=editor.state
 try{
  if(file.size>11000000)return notify('图片过大，请选择更小的图片')
  const src=await new Promise((resolve,reject)=>{
   const reader=new FileReader()
   reader.onload=()=>resolve(reader.result)
   reader.onerror=reject
   reader.readAsDataURL(file)
  })
  if(!localImage.test(src))return notify('请选择 PNG、JPEG、GIF 或 WebP 图片')
  const img=new Image()
  img.src=src
  await img.decode()
  if(editor.isDestroyed||editor.state.doc!==doc)return notify('原单元格已改变，请重新插入图片')
  if(new Blob([JSON.stringify(table)]).size+src.length>15000000)
   return notify('插入后会超出表格保存容量，请缩小图片')
  const {tr,schema}=editor.state
  tr.replaceSelectionWith(schema.nodes.cellImage.create({src,alt:file.name||'图片'}),false)
  const pos=tr.selection.from-1
  if(pos<0||tr.doc.nodeAt(pos)?.type.name!=='cellImage')return notify('请在普通文字或列表中插入图片')
  editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc,pos)))
  editor.view.focus()
 }catch{notify('图片读取失败，请重试')}
}
