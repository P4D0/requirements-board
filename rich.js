import {Decoration,DecorationSet} from '@tiptap/pm/view'
import {TextStyleKit} from '@tiptap/extension-text-style'
import {TableKit} from '@tiptap/extension-table'
import {Highlight} from '@tiptap/extension-highlight'
import {TextAlign} from '@tiptap/extension-text-align'
import {Extension} from '@tiptap/core'
import {Plugin} from '@tiptap/pm/state'

// Use the same visual levels for displayed markers and saved list starts.
// A new numbered parent resets descendants. Tasks never use a number.
function walkNumbers(doc,emit){
 function visit(parent,base,depth,counts){
  parent.forEach((node,offset,index)=>{
   const pos=base+offset
   // Every heading starts a new body sequence, even inside the same <ol>.
   // Ignore any stale start value saved on the first list after the heading.
   if(node.type.name==='heading'){
    counts.clear()
    counts.set(0,1)
    return
   }
   let level=depth+(node.attrs.indent||0)
   if(node.type.name==='listItem'||node.type.name==='taskItem'){
    // A list wrapper around a heading supplies its marker, not a body level.
    if(node.firstChild?.type.name==='heading'){
     visit(node,pos+1,depth,counts)
     return
    }
    for(const key of counts.keys())if(key>level)counts.delete(key)
    if(parent.type.name==='orderedList'){
     // Only the root can have an explicit initial number. Nested starts
     // may be stale after a split, a marker conversion or a Tab change.
     const value=counts.get(level)??(level===0&&index===0?parent.attrs.start:1)
     counts.set(level,value+1)
     emit(node,pos,level,value,parent,index)
    }
    level++
   }
   if(!node.isTextblock&&!node.isLeaf){
    const isolated=['tableCell','tableHeader'].includes(node.type.name)
    visit(node,pos+1,isolated?0:level,isolated?new Map():counts)
   }
  })
 }
 visit(doc,0,0,new Map())
}

const ContinuousLists=Extension.create({
 name:'continuousLists',
 addProseMirrorPlugins(){
  return [new Plugin({
   appendTransaction(transactions,previous,state){
    if(!transactions.some(t=>t.docChanged))return null
    const tr=state.tr
    walkNumbers(state.doc,(_node,pos,_level,value,list,index)=>{
     if(index===0&&list.attrs.start!==value)tr.setNodeAttribute(pos-1,'start',value)
    })
    return tr.docChanged?tr:null
   }
  })]
 }
})

// External editors may store absolute list depth in data-indent as well as
// nesting the HTML. Only the offset beyond the structural depth is extra.
function readIndent(el){
 const indent=Math.max(0,parseInt(el.dataset.indent,10)||0)
 if(!indent||el.hasAttribute('data-board-indent')||!el.matches('ol,ul'))return indent
 let depth=0
 for(let parent=el.parentElement;parent&&!parent.matches('td,th');parent=parent.parentElement){
  if(parent.matches('ol,ul'))depth++
 }
 return Math.max(0,indent-depth)
}

const Layout=Extension.create({
 name:'layout',
 addGlobalAttributes(){
  return [{types:['paragraph','heading','listItem','taskItem','orderedList','bulletList','taskList','tableCell','tableHeader'],attributes:{
   indent:{default:0,parseHTML:readIndent,
    renderHTML:a=>a.indent?{'data-indent':a.indent,'data-board-indent':'true',style:'margin-inline-start:'+a.indent*24+'px'}:{}},
   layout:{default:null,parseHTML:el=>{
    const props=['margin-left','padding-left','text-indent','list-style-type','line-height','background-color','color','font-size','font-weight','font-style','text-decoration-line']
    return props.filter(k=>el.style.getPropertyValue(k)).map(k=>k+':'+el.style.getPropertyValue(k)).join(';')||null
   },renderHTML:a=>a.layout?{style:a.layout}:{}}
  }}]
 }
})
// Normalize only a completed time at the caret. Some input methods also
// insert an ASCII colon before the hour, e.g. 周四早:9：00.
function fixClock(state){
 const {$from,empty}=state.selection
 if(!empty||!$from.parent.isTextblock)return null
 const offset=$from.parentOffset
 const left=$from.parent.textBetween(Math.max(0,offset-12),offset,'','\uFFFC')
 const match=/(?<!\d)(?:(?:早上?|上午|中午|下午|晚上?|凌晨|傍晚)(:))?([01]?\d|2[0-3])：[0-5]\d$/.exec(left)
 if(!match||/^\d/.test($from.nodeAfter?.text||''))return null
 const colon=$from.pos-3
 const marks=state.doc.resolve(colon).nodeAfter.marks
 const tr=state.tr.replaceWith(colon,colon+1,state.schema.text(':',marks))
 if(match[1])tr.delete(colon-match[2].length-1,colon-match[2].length)
 return tr
}
const ClockInput=Extension.create({
 name:'clockInput',
 addProseMirrorPlugins(){
  const editor=this.editor
  return [new Plugin({
   appendTransaction(transactions,previous,state){
    if(!transactions.some(t=>t.docChanged&&!t.getMeta('paste'))||editor.view.composing)return null
    return fixClock(state)
   },
   props:{handleDOMEvents:{compositionend(view){
    setTimeout(()=>{
     if(view.isDestroyed||view.composing)return
     const tr=fixClock(view.state)
     if(tr)view.dispatch(tr)
    },0)
    return false
   }}}
  })]
 }
})

export const extras=[ClockInput,Layout,ContinuousLists,TextStyleKit,TableKit,Highlight.configure({multicolor:true}),TextAlign.configure({types:['paragraph','heading']})]
export function htmlPaste(html){
 const template=document.createElement('template')
 template.innerHTML=html
 const root=template.content
 root.querySelectorAll('style,script,iframe,object,link,meta').forEach(n=>n.remove())
 // Nested list tags already encode depth. Don't add the source editor's
 // marker gutters a second time. Explicit board data-indent stays intact.
 for(const el of root.querySelectorAll('ol,ul,li,li > p,li > div,li > div > p')){
  for(const prop of ['margin-left','padding-left','text-indent'])el.style.removeProperty(prop)
 }
 for(const n of root.querySelectorAll('.sl-list-prefix')){
  const li=n.closest('li'),list=li?.parentElement
  if(!list)continue
  const label=n.textContent.trim()
  if(n.querySelector('input[type=checkbox],[role=checkbox]'))continue
  if(/^[☐☑✅□]$/.test(label)||n.querySelector('[class*=checkbox]')){
   li.dataset.type='taskItem'
   li.dataset.checked=String(/^[☑✅]$/.test(label)||!!n.querySelector('[class*=checked]'))
  }else if(list.tagName==='OL'&&li===list.firstElementChild){
   if(/^\d+[.)、]$/.test(label))list.start=parseInt(label)
   else if(/^[a-z][.)]$/.test(label)){
    list.type=list.parentElement.closest('ol ol')?'i':'a'
    if(list.type==='a')list.start=label.charCodeAt(0)-96
   }
  }
  n.remove()
 }
 for(const n of root.querySelectorAll('div')){
  if(n.querySelector('p,div,ul,ol,table,h1,h2,h3,li'))continue
  const p=document.createElement('p')
  p.style.cssText=n.style.cssText
  p.append(...n.childNodes);n.replaceWith(p)
 }
 for(const n of root.querySelectorAll('font[color]'))n.style.color=n.getAttribute('color')
 for(const n of root.querySelectorAll('span,b,strong,i,u,font,em')){
  if(n.style.background&&!n.style.backgroundColor)n.style.backgroundColor=n.style.background
  if(n.tagName!=='SPAN'&&n.style.cssText){
   const span=document.createElement('span');span.style.cssText=n.style.cssText
   span.append(...n.childNodes);n.append(span)
  }
 }
 for(const n of root.querySelectorAll('input[type=checkbox],[role=checkbox], [data-type=taskItem],li[data-checked]')){
  if(!root.contains(n))continue
  let li=n.closest('li')
  if(!li){
   const block=n.closest('p')||n
   const list=document.createElement('ul')
   li=document.createElement('li')
   block.before(list);list.append(li)
   if(block===n){while(n.nextSibling&&n.nextSibling.nodeName!=='BR')li.append(n.nextSibling)}
   else li.append(block)
  }
  if(li.parentElement.tagName==='OL'){
   const ul=document.createElement('ul'),ol=li.parentElement
   ul.append(...ol.childNodes);ol.replaceWith(ul)
  }
  li.dataset.type='taskItem'
  li.dataset.checked=String(n.checked||n.getAttribute('aria-checked')==='true'||li.dataset.checked==='true')
  li.parentElement.dataset.type='taskList'
  if(n!==li)n.remove()
 }
 for(const cell of root.querySelectorAll('td,th')){
  if(cell.closest('table')?.querySelectorAll('td,th').length===1){
   const block=document.createElement('div');block.style.cssText=cell.style.cssText;block.append(...cell.childNodes)
   cell.closest('table').replaceWith(block)
  }
 }
 for(const list of root.querySelectorAll('ul[data-type=taskList]')){
  for(const li of list.children)if(li.tagName==='LI'&&!li.dataset.type)li.dataset.type='taskItem'
 }
 return template.innerHTML
}

// Generate labels per cell without putting numbers into the editable text or SQLite.
export function listLabels({doc}){
 const counters=[],labels=[]
 walkNumbers(doc,(node,pos,level,value)=>{
  labels.push(Decoration.node(pos,pos+node.nodeSize,{
   'data-cycle':String(level%3),value:String(value)
  }))
 })
 doc.descendants((node,pos,parent,index)=>{
  if(node.type.name!=='heading'||index!==0||parent.type.name!=='listItem')return
  if(doc.resolve(pos).node(-1).type.name!=='orderedList')return
  const level=node.attrs.level
  while(counters.length<level-1)counters.push(1)
  counters.length=level
  counters[level-1]=(counters[level-1]||0)+1
  const label=counters.join('.')+(level===1?'.':'')
  labels.push(Decoration.node(pos,pos+node.nodeSize,{'data-outline':label}))
 })
 return labels.length?DecorationSet.create(doc,labels):null
}
