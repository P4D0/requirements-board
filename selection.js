// Let the editor handle normal clicks and native text selection until a drag
// starts in blank space or reaches a different cell.
export function gridSelection(list,bar,changed){
 let drag,frame,selected=[]
 const scroll=list.parentElement
 list.tabIndex=-1
 // Native paste shortcuts need an editable focus target even outside a text editor.
 const proxy=document.createElement('textarea')
 proxy.tabIndex=-1;proxy.className='clipboardTarget'
 proxy.setAttribute('aria-label','表格选区')
 proxy.onbeforeinput=e=>e.preventDefault()
 function focus(){
  if(!list.contains(proxy))list.append(proxy)
  proxy.focus({preventScroll:true})
 }
 function clear(){
  if(!selected.length)return
  proxy.remove()
  for(const cell of selected)cell.classList.remove('picked')
  selected=[]
  changed()
 }
 function select(a,b){
  const rows=Array.from(list.querySelectorAll('.row'))
  const y=rows.indexOf(a.parentElement),end=rows.indexOf(b.parentElement)
  const x=Array.from(a.parentElement.children).indexOf(a)
  const right=Array.from(b.parentElement.children).indexOf(b)
  if(y<0||end<0)return
  for(const cell of selected)cell.classList.remove('picked')
  selected=[]
  for(let i=Math.min(y,end);i<=Math.max(y,end);i++){
   for(let j=Math.min(x,right);j<=Math.max(x,right);j++){
    const cell=rows[i].children[j]
    cell.classList.add('picked')
    selected.push(cell)
   }
  }
  changed()
 }
 function hitText(cell,x,y){
  const walker=document.createTreeWalker(cell,NodeFilter.SHOW_TEXT)
  const range=document.createRange()
  while(walker.nextNode()){
   if(!walker.currentNode.textContent.trim())continue
   range.selectNodeContents(walker.currentNode)
   for(const r of range.getClientRects()){
    if(x>=r.left-1&&x<=r.right+1&&y>=r.top-2&&y<=r.bottom+2)return true
   }
  }
  return false
 }
 function stop(){
  cancelAnimationFrame(frame)
  drag=null
  list.classList.remove('picking')
 }
 document.addEventListener('mousedown',e=>{
  if(bar.contains(e.target)||e.button!==0)return
  stop();clear()
  const cell=e.target.closest('.row > .cell')
  if(!cell||!list.contains(cell)||e.target.closest('input,select,button,label')||e.ctrlKey||e.metaKey)return
  const x=e.clientX,y=e.clientY
  drag={cell,x,y,blank:!hitText(cell,x,y)}
 },true)
 function move(){
  const d=drag
  if(!d)return
  const r=scroll.getBoundingClientRect(),top=document.getElementById('head').getBoundingClientRect().bottom
  const x=Math.max(r.left+2,Math.min(r.right-3,d.mx))
  const y=Math.max(top+2,Math.min(r.bottom-3,d.my))
  const cell=document.elementFromPoint(x,y)?.closest('.row > .cell')
  if(!d.last&&!d.blank){
   const box=d.cell.getBoundingClientRect()
   if(cell===d.cell||(!cell&&x>=box.left&&x<=box.right&&y>=box.top&&y<=box.bottom))return
  }
  if(!d.last){
   list.classList.add('picking')
   focus()
  }
  window.getSelection()?.removeAllRanges()
  const target=cell||d.last||d.cell
  if(target!==d.last){select(d.cell,target);d.last=target}
  const dx=d.mx<r.left+12?-14:d.mx>r.right-12?14:0
  const dy=d.my<top+8?-12:d.my>r.bottom-10?12:0
  if(dx||dy){
   scroll.scrollBy(dx,dy)
   frame=requestAnimationFrame(move)
  }
 }
 document.addEventListener('mousemove',e=>{
  if(!drag)return
  if(!(e.buttons&1)){stop();return}
  if(!drag.last&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4)return
  drag.mx=e.clientX;drag.my=e.clientY
  cancelAnimationFrame(frame);move()
  if(drag?.last){e.preventDefault();e.stopPropagation()}
 },true)
 list.addEventListener('click',e=>{
  if(!selected.length&&e.target.matches('.row > .note'))e.target.querySelector('.tiptap')?.focus({preventScroll:true})
 })
 list.addEventListener('dragstart',e=>{if(drag)e.preventDefault()},true)
 document.addEventListener('mouseup',stop,true)
 window.addEventListener('blur',stop)
 list.addEventListener('keydown',e=>{if(e.key==='Escape')clear()})
 return {get cells(){return selected},clear,select,focus}
}
