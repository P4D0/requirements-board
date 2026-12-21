import {Decoration,DecorationSet} from '@tiptap/pm/view'
import {TextStyleKit} from '@tiptap/extension-text-style'
import {TableKit} from '@tiptap/extension-table'
import {Highlight} from '@tiptap/extension-highlight'
import {TextAlign} from '@tiptap/extension-text-align'
import {Extension} from '@tiptap/core'
import {Plugin} from '@tiptap/pm/state'

// Each parent has its own sequence. Text and tasks between lists don't reset it.
const ContinuousLists=Extension.create({
 name:'continuousLists',
 addProseMirrorPlugins(){
  return [new Plugin({
   appendTransaction(transactions,previous,state){
    if(!transactions.some(t=>t.docChanged))return null
    const tr=state.tr
    function numberLists(parent,base){
     const sequences=new Map()
     parent.forEach((child,offset)=>{
      const pos=base+offset
      if(child.type.name==='orderedList'){
       const key=child.attrs.indent||0
       const next=sequences.get(key)??child.attrs.start
       if(child.attrs.start!==next)tr.setNodeAttribute(pos,'start',next)
       sequences.set(key,next+child.childCount)
      }
      if(!child.isLeaf&&!child.isTextblock)numberLists(child,pos+1)
     })
    }
    numberLists(state.doc,0)
    return tr.docChanged?tr:null
   }
  })]
 }
})

const Layout=Extension.create({
 name:'layout',
 addGlobalAttributes(){
  return [{types:['paragraph','heading','listItem','taskItem','orderedList','bulletList','taskList','tableCell','tableHeader'],attributes:{
   indent:{default:0,parseHTML:el=>Math.max(0,parseInt(el.dataset.indent,10)||0),
    renderHTML:a=>a.indent?{'data-indent':a.indent,style:'margin-inline-start:'+a.indent*24+'px'}:{}},
   layout:{default:null,parseHTML:el=>{
    const props=['margin-left','padding-left','text-indent','list-style-type','line-height','background-color','color','font-size','font-weight','font-style','text-decoration-line']
    return props.filter(k=>el.style.getPropertyValue(k)).map(k=>k+':'+el.style.getPropertyValue(k)).join(';')||null
   },renderHTML:a=>a.layout?{style:a.layout}:{}}
  }}]
 }
})
export const extras=[Layout,ContinuousLists,TextStyleKit,TableKit,Highlight.configure({multicolor:true}),TextAlign.configure({types:['paragraph','heading']})]
export function htmlPaste(html){
 const template=document.createElement('template')
 template.innerHTML=html
 const root=template.content
 root.querySelectorAll('style,script,iframe,object,link,meta').forEach(n=>n.remove())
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
 // Structural nesting and extra Tab offsets both contribute to the visible level.
 // A new parent starts fresh child counters. Tasks don't consume a number.
 function visit(parent,base,depth,counts){
  parent.forEach((node,offset,index)=>{
   const pos=base+offset
   let level=depth+(node.attrs.indent||0)
   if(node.type.name==='listItem'||node.type.name==='taskItem'){
    for(const key of counts.keys())if(key>level)counts.delete(key)
    if(parent.type.name==='orderedList'){
     const value=counts.get(level)??(index===0?parent.attrs.start:1)
     counts.set(level,value+1)
     labels.push(Decoration.node(pos,pos+node.nodeSize,{
      'data-cycle':String(level%3),value:String(value)
     }))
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
