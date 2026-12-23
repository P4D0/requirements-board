import {CellImage,indentImage,insertImage} from './cellImage.js'
import {selectLevel} from './levelSelection.js'
import {indentLine,listBoundary,pasteList} from './listLines.js'
import {gridSelection} from './selection.js'
import {richId,readGrid,applyGrid,copyColumn,markdownTasks} from './gridPaste.js'
import {extras,htmlPaste,listLabels} from './rich.js'
import {Editor,wrappingInputRule} from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import {ListItem,OrderedList} from '@tiptap/extension-list'
import TaskItem from '@tiptap/extension-task-item'
import TaskList from '@tiptap/extension-task-list'
import {Markdown} from '@tiptap/markdown'
const itemContent='(paragraph | heading) block*'
// The ordered-only tokenizer attaches a following bullet to the last
// numbered child. Let the standard Markdown lexer parse mixed runs.
const tokenizer=OrderedList.config.markdownTokenizer
const MixedLists=OrderedList.extend({
 addInputRules(){
  // Tiptap also passes Enter as a newline to whitespace-based input rules.
  const rules=this.parent()
  for(const rule of rules)rule.find=/^(\d+)\. $/
  return rules
 },
 markdownTokenizer:{...tokenizer,tokenize(src,tokens,lexer){
  if(/^ *\d+[.)]\s/.test(src)&&/\n[ \t]*[-+*][ \t]+/.test(src))return undefined
  return tokenizer.tokenize(src,tokens,lexer)
 }}
})
const extensions=[StarterKit.configure({orderedList:false,listItem:false,link:{openOnClick:false,autolink:false},trailingNode:false}),...extras,CellImage,MixedLists,ListItem.extend({content:itemContent}),TaskList,TaskItem.extend({
 content:itemContent,
 addInputRules(){return [wrappingInputRule({find:/^\s*(?:- )?\[([ xX]?)\] $/,type:this.type,getAttributes:m=>({checked:m[1].toLowerCase()==='x'})})]}
}).configure({nested:true}),Markdown.configure({markedOptions:{breaks:true}})]
const $=id=>document.getElementById(id)
import {header,normalize,paintTag} from './fields.js'
let choices={}
let state,version,editors=[],folded=new Set(),timer,busy=false,dirty=false,conflict=false
function toast(msg){$('toast').hidden=false;$('toast').textContent=msg;clearTimeout(timer);timer=setTimeout(()=>$('toast').hidden=true,2400)}
// Snapshots stay in memory for this page. SQLite receives only the current state.
const past=[],future=[]
let current,lastInput,lastTime=0
const formatBar=$('formatBar')
const red='#dc2626',yellow='#fff18a'
let activeEditor=null
const formats={
 bold:['加粗','B',chain=>chain.toggleBold()],
 italic:['斜体','I',chain=>chain.toggleItalic()],
 underline:['下划线','U',chain=>chain.toggleUnderline()],
 strike:['删除线','S',chain=>chain.toggleStrike()],
 yellow:['标黄','标黄',(chain,on)=>on?chain.unsetBackgroundColor():chain.setBackgroundColor(yellow)],
 red:['红字','红字',(chain,on)=>on?chain.unsetColor():chain.setColor(red)],
 clear:['清除文字格式','清除格式',chain=>chain.unsetBold().unsetItalic().unsetUnderline().unsetStrike().unsetHighlight().unsetMark('textStyle')]
}
const cells=gridSelection($('list'),formatBar,()=>{
 const count=cells.cells.length
 $('cellTools').hidden=!count
 $('pickCount').textContent=count?'已选 '+count+' 格':''
 updateFormatBar(null)
})
function selectedEditors(){
 const nodes=new Set(cells.cells.map(c=>c.querySelector('.tiptap')).filter(Boolean))
 return editors.filter(e=>nodes.has(e.view.dom)&&!e.isEmpty)
}
function formatCells(key,apply,on){
 const batch=selectedEditors()
 if(!batch.length)return
 const temp=new Editor({extensions,content:''})
 const first=cells.cells[0],last=cells.cells.at(-1)
 const find=c=>'.row[data-pos="'+c.parentElement.dataset.pos+'"] > [data-field="'+c.dataset.field+'"]'
 const a=find(first),b=find(last)
 try{
  for(const ed of batch){
   temp.commands.setContent(ed.getJSON(),{emitUpdate:false})
   const chain=temp.chain().selectAll()
   if(['bold','strike','italic','underline'].includes(key)){
    if(on)chain.unsetMark(key).run()
    else chain.setMark(key).run()
   }else apply(chain,on).run()
   const cell=ed.view.dom.closest('.cell'),id=cell.dataset.field
   const row=state.rows[cell.parentElement.dataset.pos]
   row[id==='name'?'c_name_rich':id==='note'?'rich':id+'_rich']=temp.getJSON()
   row.updated=now()
  }
 }finally{temp.destroy()}
 save();draw()
 cells.select(document.querySelector(a),document.querySelector(b))
 cells.focus()
}
function selectionShape(){
 const selected=cells.cells
 const height=new Set(selected.map(c=>c.parentElement)).size
 return {height,width:selected.length/height}
}
function rangeData(){
 const table=document.createElement('table'),lines=[]
 table.dataset.board='1'
 let prev,tr
 const byNode=new Map(editors.map(ed=>[ed.view.dom,ed]))
 for(const cell of cells.cells){
  if(prev!==cell.parentElement){prev=cell.parentElement;tr=table.insertRow();lines.push([])}
  const ed=byNode.get(cell.querySelector('.tiptap')),td=tr.insertCell()
  let value=state.rows[prev.dataset.pos][cell.dataset.field]||''
  if(cell.tagName==='TIME')td.dataset.timestamp=cell.dataset.field
  if(ed){td.innerHTML=ed.getHTML();value=ed.getMarkdown()}
  else td.textContent=value
  lines.at(-1).push(/[\t\r\n"]/.test(value)?'"'+value.replace(/"/g,'""')+'"':value)
 }
 return {'text/html':table.outerHTML,'text/plain':lines.map(line=>line.join('\t')).join('\n')}
}
function clearRange(cut=false){
 const selected=cells.cells
 if(!selected.length)return
 const writable=selected.filter(c=>c.tagName!=='TIME')
 if(!writable.length){toast('自动时间列只读');return}
 const stamp=now()
 for(const cell of writable){
  const row=state.rows[cell.parentElement.dataset.pos],id=cell.dataset.field
  if(!row[id]&&!row[richId(id)])continue
  row[id]=''
  if(cell.classList.contains('note'))delete row[richId(id)]
  row.updated=stamp
 }
 lastInput=null
 save();draw()
 toast((cut?'已剪切 ':'已清空 ')+writable.length+' 格'+(writable.length<selected.length?'，已跳过自动时间列':'')+' · 可撤销')
}
async function rangeAction(action){
 const selection=cells.cells,revision=current
 if(!selection.length)return
 if(action==='clear'){clearRange();return}
 if(action==='cut'&&selection.every(c=>c.tagName==='TIME')){toast('自动时间列只读');return}
 try{
  if(action==='paste'){
   const [item]=await navigator.clipboard.read()
   const data=new DataTransfer()
   for(const type of ['text/plain','text/html']){
    if(item?.types.includes(type))data.setData(type,await (await item.getType(type)).text())
   }
   if(selection!==cells.cells||revision!==current)return
   if(!data.types.length){toast('剪贴板中没有可粘贴的文字或表格');return}
   $('list').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  }else{
   const data=rangeData()
   const item=new ClipboardItem(Object.fromEntries(Object.entries(data).map(([type,text])=>[type,new Blob([text],{type})])))
   await navigator.clipboard.write([item])
   if(action==='cut'&&selection===cells.cells&&revision===current)clearRange(true)
   else toast('已复制 '+selection.length+' 格')
  }
 }catch{toast(action==='paste'?'无法读取剪贴板，请用 ⌘V 或 Ctrl+V':'无法写入剪贴板，原内容已保留')}
}
for(const [id,title] of Object.entries({copy:'复制',cut:'剪切',paste:'粘贴',clear:'清空'})){
 const btn=document.createElement('button')
 btn.type='button';btn.dataset.action=id;btn.textContent=title
 btn.onmousedown=e=>e.preventDefault()
 btn.onclick=()=>rangeAction(id)
 $('cellTools').append(btn)
}
$('list').addEventListener('copy',e=>{
 if(!cells.cells.length)return
 e.preventDefault()
 for(const [type,text] of Object.entries(rangeData()))e.clipboardData.setData(type,text)
 toast('已复制 '+cells.cells.length+' 格')
})
$('list').addEventListener('cut',e=>{
 if(!cells.cells.length)return
 e.preventDefault();rangeAction('cut')
})
$('list').addEventListener('keydown',e=>{
 if(!cells.cells.length||e.isComposing)return
 if(e.key.toLowerCase()==='v'&&e.ctrlKey&&!e.metaKey&&/Mac/.test(navigator.platform)){
  e.preventDefault()
  if(!e.repeat)rangeAction('paste')
 }else if(e.key==='Backspace'||e.key==='Delete'){
  e.preventDefault()
  if(!e.repeat)clearRange()
 }else if((e.ctrlKey||e.metaKey)&&['c','x'].includes(e.key.toLowerCase())){
  e.preventDefault()
  if(!e.repeat)rangeAction(e.key.toLowerCase()==='x'?'cut':'copy')
 }
})
const picture=document.createElement('button')
picture.type='button'
picture.title=picture.ariaLabel='插入图片'
picture.innerHTML='<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m4 18 5-5 3 3 4-5 5 6"/></svg>'
picture.onmousedown=e=>e.preventDefault()
picture.onclick=()=>{
 const editor=activeEditor
 if(!editor)return
 const picker=document.createElement('input')
 picker.type='file'
 picker.accept='image/png,image/jpeg,image/webp,image/gif'
 picker.onchange=()=>{
  if(picker.files.length&&!editor.isDestroyed)insertImage(editor,picker.files[0],state,toast)
 }
 picker.click()
}
function updateFormatBar(editor){
 picture.disabled=!editor
 const batch=cells.cells.length?selectedEditors():[]
 activeEditor=editor
 const style=editor?.getAttributes('textStyle')
 for(const btn of formatBar.querySelectorAll('[data-format]')){
  const key=btn.dataset.format
  btn.disabled=!editor&&!batch.length
  if(key==='clear')continue
  const on=key==='yellow'?style?.backgroundColor===yellow:key==='red'?style?.color===red:editor?.isActive(key)
  const marked=batch.length?batch.every(ed=>{
   let ok=true
   ed.state.doc.descendants(n=>{
    if(!n.isText)return
    if(!n.marks.some(m=>key==='red'?m.attrs.color===red:key==='yellow'?m.attrs.backgroundColor===yellow:m.type.name===key))ok=false
   })
   return ok
  }):on
  btn.setAttribute('aria-pressed',String(!!marked))
 }
}
for(const [key,[title,label,apply]] of Object.entries(formats)){
 const btn=document.createElement('button')
 btn.type='button';btn.title=title;btn.ariaLabel=title;btn.textContent=label;btn.dataset.format=key
 btn.onmousedown=e=>e.preventDefault()
 btn.onclick=()=>{
  if(cells.cells.length)return formatCells(key,apply,btn.getAttribute('aria-pressed')==='true')
  const editor=activeEditor
  if(!editor||editor.isDestroyed)return
  lastInput=null
  apply(editor.chain().focus(undefined,{scrollIntoView:false}),btn.getAttribute('aria-pressed')==='true').run()
  lastInput=null
  updateFormatBar(editor)
 }
 formatBar.append(btn)
}
const spacingValues=[1,1.25,1.5,1.75,2,2.5,3]
function renderSpacing(){
 const value=spacingValues.includes(state.lineSpacing)?state.lineSpacing:2
 $('list').style.setProperty('--line-spacing',value)
 spacing.textContent='行距 '+value+' 倍 ⌄'
 for(const button of spacingMenu.children)
  button.setAttribute('aria-pressed',String(Number(button.value)===value))
}
const spacing=document.createElement('button'),spacingMenu=document.createElement('div')
spacing.type='button'
spacing.ariaLabel='行距'
spacing.title='设置全表行距'
spacingMenu.id='spacingMenu'
spacingMenu.popover='auto'
spacing.popoverTargetElement=spacingMenu
spacing.onmousedown=spacingMenu.onmousedown=e=>e.preventDefault()
spacingMenu.addEventListener('beforetoggle',e=>{
 if(e.newState!=='open')return
 const rect=spacing.getBoundingClientRect()
 spacingMenu.style.top=rect.bottom+5+'px'
 spacingMenu.style.left=Math.max(4,Math.min(rect.left,innerWidth-135))+'px'
})
for(const value of spacingValues){
 const button=document.createElement('button')
 button.type='button'
 button.value=value
 button.textContent=value===2?'2 倍（默认）':value+' 倍'
 button.onclick=()=>{
  spacingMenu.hidePopover()
  if(state.lineSpacing===value)return
  state.lineSpacing=value
  renderSpacing()
  save()
 }
 spacingMenu.append(button)
}
formatBar.querySelector('[data-format=clear]').before(picture,spacing,spacingMenu)
updateFormatBar(null)
function syncFormatBar({editor}){
 if(editor.isFocused)updateFormatBar(editor)
}
function historyButtons(){
 $('undo').disabled=!past.length
 $('redo').disabled=!future.length
}
function save(source){
 const next=JSON.stringify(state)
 if(next===current)return
 const time=performance.now()
 if(!source||source!==lastInput||time-lastTime>900){
  past.push(current)
  while(past.length>1&&(past.length>100||past.reduce((sum,s)=>sum+s.length,0)>24000000))past.shift()
 }
 lastInput=source;lastTime=time
 current=next;future.length=0
 historyButtons()
 persist()
}
function travel(redo){
 const from=redo?future:past,to=redo?past:future
 if(!from.length){toast(redo?'没有可重做的操作':'没有可撤销的操作');return}
 const active=document.activeElement
 const sc=$('head').parentElement
 const x=sc.scrollLeft,y=sc.scrollTop
 const rowIndex=active.closest('.row')?.dataset.pos
 const field=active.closest('.cell')?.dataset.field
 const caret=editors.find(ed=>ed.view.dom===active)?.state.selection.head
 const before=state
 to.push(current)
 current=from.pop()
 state=JSON.parse(current)
 lastInput=null
 if(before.group!==state.group)folded.clear()
 historyButtons()
 draw()
 if(rowIndex!=null&&field&&before.rows.length===state.rows.length){
  const cell=document.querySelector('.row[data-pos="'+rowIndex+'"] > [data-field="'+field+'"]')
  const input=cell?.querySelector('.tiptap,input[type=datetime-local]')
  if(input&&caret!=null){
   const ed=editors.find(e=>e.view.dom===input)
   if(ed){
    ed.commands.setTextSelection(Math.min(caret,ed.state.doc.content.size-1))
    ed.view.focus()
   }
  }else input?.focus({preventScroll:true})
 }
 sc.scrollLeft=x
 sc.scrollTop=y
 persist()
 toast(redo?'已重做':'已撤销')
}
$('undo').onclick=()=>travel(false)
$('redo').onclick=()=>travel(true)
for(const event of ['pointerdown','focusin','paste','cut','drop','change'])document.addEventListener(event,()=>{lastInput=null},true)
document.addEventListener('beforeinput',e=>{
 if(['insertFromPaste','insertFromDrop','deleteByCut'].includes(e.inputType)){
  lastInput=null
  setTimeout(()=>{lastInput=null},0)
 }
},true)
document.addEventListener('keydown',e=>{
 if(e.isComposing||e.keyCode===229||e.altKey||$('fieldDialog').open||$('boardDialog').open||e.target===$('query')||!current)return
 if(!(e.ctrlKey||e.metaKey)){
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','Enter','Tab'].includes(e.key))lastInput=null
  return
 }
 const key=e.key.toLowerCase()
 if(key!=='z'&&key!=='y')return
 e.preventDefault();e.stopImmediatePropagation()
 travel(key==='y'||e.shiftKey)
},true)
const boardId=location.pathname==='/'?1:Number(location.pathname.split('/').pop())
const stateUrl=boardId===1?'/state':'/state/'+boardId
const boardSelect=$('boardSelect'),boardDialog=$('boardDialog')
let boardName
function showBoards(boards){
 boardSelect.replaceChildren(...boards.map(b=>new Option(b.name,b.id)))
 boardSelect.value=String(boardId)
 boardName=boardSelect.selectedOptions[0].text
 document.title=boardName+' · 轻表'
}
async function switchBoard(id){
 boardSelect.value=String(boardId)
 if(id===boardId)return
 const main=document.querySelector('main')
 main.inert=true
 while(busy)await new Promise(resolve=>setTimeout(resolve,40))
 if(dirty){
  main.inert=false
  toast('当前表格尚未保存，请先重试保存或导出备份')
  return
 }
 location.assign(id===1?'/':'/board/'+id)
}
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})
boardSelect.onchange=()=>switchBoard(Number(boardSelect.value))
function boardBusy(value){
 $('deleteBoard').disabled=$('boardSubmit').disabled=$('boardCancel').disabled=value
}
$('deleteBoard').onclick=async ()=>{
 if(busy||dirty){$('boardError').textContent='请先等待保存完成或重试保存';return}
 const last=boardSelect.options.length===1?'删除后将自动新建一张空白表。':''
 if(!confirm('确定删除「'+boardName+'」及其中的 '+state.rows.length+' 条记录吗？此操作无法撤销。'+last))return
 boardBusy(true)
 try{
  const response=await fetch('/boards/delete',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({id:boardId,name:boardName,version})})
  if([404,409].includes(response.status)){$('boardError').textContent='表格已变更或已删除，请刷新后查看';return}
  if(!response.ok)throw Error()
  const {id}=await response.json()
  location.replace(id===1?'/':'/board/'+id)
 }catch{$('boardError').textContent='无法确认删除结果，请刷新查看'}
 finally{boardBusy(false)}
}
function editBoard(rename){
 $('deleteBoard').hidden=!rename
 $('boardHeading').textContent=rename?'管理表格':'新建表格'
 $('boardSubmit').textContent=rename?'保存':'创建'
 $('boardName').value=rename?boardName:''
 $('boardError').textContent=''
 boardDialog.showModal()
 $('boardName').select()
 $('boardForm').onsubmit=async event=>{
  event.preventDefault()
  const name=$('boardName').value.trim()
  if(!name){$('boardError').textContent='请输入表格名称';return}
  boardBusy(true)
  try{
   const response=await fetch('/boards',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(rename?{id:boardId,name}:{name})})
   if(response.status===409){$('boardError').textContent='已有同名表格，请换一个名称';return}
   if(!response.ok)throw Error()
   const result=await response.json()
   boardDialog.close()
   if(rename){
    boardName=name
    boardSelect.selectedOptions[0].text=name
    document.title=name+' · 轻表'
   }else{
    boardSelect.add(new Option(name,result.id))
    await switchBoard(result.id)
   }
  }catch{$('boardError').textContent='表格未保存，请重试'}
  finally{boardBusy(false)}
 }
}
boardDialog.oncancel=e=>{if($('boardSubmit').disabled)e.preventDefault()}
$('boardCancel').onclick=()=>boardDialog.close()
$('newBoard').onclick=()=>editBoard(false)
$('renameBoard').onclick=()=>editBoard(true)
function showSaved(){
 const saved=$('saved')
 saved.dataset.ok=''
 saved.textContent=saved.title='✓ 已保存到本机 SQLite'
}
async function persist(){
 dirty=true
 if(busy||conflict)return
 busy=true
 delete $('saved').dataset.ok
 $('saved').removeAttribute('title')
 $('saved').textContent='保存中…'
 try{
  while(dirty){
   dirty=false
   const r=await fetch(stateUrl,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({state,version})})
   if(!r.ok){conflict=r.status===409;throw Error()}
   version=(await r.json()).version
  }
  showSaved()
 }catch{
  dirty=true
  $('saved').textContent=conflict?'其他页面已修改，请导出备份后刷新':'未保存，请点击重试或导出备份'
 }finally{busy=false}
}
$('saved').onclick=()=>{if(dirty)persist()}
window.onbeforeunload=e=>{if(dirty||busy){e.preventDefault();e.returnValue=true}}
async function start(){
 document.querySelector('main').inert=true
 try{
  const r=await fetch(stateUrl,{cache:'no-store'})
  if(r.status===404){
   const {first}=await r.json()
   if(first&&first!==boardId){location.replace(first===1?'/':'/board/'+first);return}
  }
  if(!r.ok)throw Error()
  const data=await r.json()
  ;({state,version}=data)
  showBoards(data.boards)
  normalize(state)
  current=JSON.stringify(state)
  historyButtons()
  draw()
  showSaved()
  document.querySelector('main').inert=false
 }catch{$('saved').textContent='读取本地数据库失败，请刷新'}
}
function now(){return new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date())}
function el(parent,tag,cls='',text=''){const n=document.createElement(tag);n.className=cls;n.textContent=text;parent.append(n);return n}
function add(field,value){
 const r={name:'',s:choices.s?.[0]||'',p:'',note:'',updated:now(),created:now()}
 for(const c of state.columns)if(c.id.startsWith('c_'))r[c.id]=''
 if(field)r[field]=value
 state.rows.push(r);$('query').value='';folded.delete(r[state.group]);save();draw(r,true)
}
function tag(f,v){return 'tag '+(v?(f==='p'?'p'+Math.min(3,choices[f].indexOf(v)):'s'+choices[f].indexOf(v)%7):'blank')}
function row(parent,r,i){
 const line=el(parent,'div','grid row')
 line.dataset.pos=state.rows.indexOf(r)
 el(line,'div','num',i+1)
 const cell=()=>el(line,'div','cell')
 let nameCell,note,updated
 function selectCell(f){
  r[f]??=''
  const sel=el(cell(),'select',tag(f,r[f]));sel.ariaLabel=state.columns.find(c=>c.id===f).title
  const col=state.columns.find(c=>c.id===f)
  for(const v of choices[f])sel.add(paintTag(new Option(v||'未设置',v),col,v))
  paintTag(sel,col,r[f])
  sel.value=r[f]
  sel.onchange=()=>{
   r[f]=sel.value;sel.className=tag(f,r[f]);paintTag(sel,col,r[f]);touch()
   if(state.group===f){redrawAfterMove(line);toast('已移至「'+(r[f]||'未设置')+'」')}
  }
 }
 function touch(source){r.updated=now();if(updated)updated.textContent=r.updated;save(source)}
 for(const c of state.columns){
  const f=c.id
  if(f==='name')nameCell=el(line,'div','cell note nameCell')
  else if(f==='note')note=el(line,'div','cell note')
  else if(f==='updated')updated=el(line,'time','cell',r.updated)
  else if(f==='created')el(line,'time','cell',r.created)
  else if(c.type==='select')selectCell(f)
  else if(c.type==='time'){
   const input=el(cell(),'input')
   input.type='datetime-local';input.ariaLabel=c.title;input.value=r[f]||''
   input.oninput=()=>{if(!input.validity.badInput){r[f]=input.value;touch(input)}}
  }else richCell(el(line,'div','cell note'),f,f+'_rich')
  line.lastElementChild.dataset.field=f
 }
 const del=el(line,'button','plain del','×');del.title='删除记录'
 del.onclick=()=>{if(confirm('删除「'+(r.name||'未命名记录')+'」？')){state.rows.splice(state.rows.indexOf(r),1);save();draw()}}
 if(nameCell){
  const name=richCell(nameCell,'name','c_name_rich')
  name.classList.add('name')
  name.addEventListener('keydown',e=>{
   if(e.key==='Enter'&&!e.isComposing){e.preventDefault();e.stopPropagation();name.blur()}
  },true)
 }
 if(note)richCell(note,'note','rich')
 function richCell(note,key,rich){
 const isName=key==='name'
 const initial=r[rich]||(isName?{type:'doc',content:[{type:'paragraph',content:r.name?[{type:'text',text:r.name}]:[]}]}:r[key]||'')
 const editor=new Editor({element:note,extensions,content:initial,contentType:isName||r[rich]?'json':'markdown',
 onFocus:({editor})=>updateFormatBar(editor),
 onSelectionUpdate:syncFormatBar,
 onTransaction:syncFormatBar,
 onBlur:({editor})=>{if(activeEditor===editor)updateFormatBar(null)},
 enableInputRules:!isName,enablePasteRules:!isName,
 editorProps:{decorations:listLabels,handleKeyDown(view,event){
  if(selectLevel(view,event))return true
  if(['Backspace','Delete','Enter',' '].includes(event.key)&&listBoundary(editor,event,()=>{lastInput=null}))return true
  if(event.key!=='Tab'||event.ctrlKey||event.metaKey||event.altKey)return false
  event.preventDefault()
  if(!event.isComposing&&!indentImage(view,event.shiftKey))indentLine(editor,event.shiftKey)
  return true
 },handlePaste(view,event){
  setTimeout(()=>{lastInput=null},0)
  const text=event.clipboardData.getData('text/plain')
  const url=text.trim()
  const {from,to}=view.state.selection
  if(from<to&&view.state.doc.textBetween(from,to).trim()&&/^https?:\/\/[^\s]+$/i.test(url)&&URL.canParse(url)){
   lastInput=null
   return editor.commands.setLink({href:url})
  }
  if(isName&&text){
   view.dispatch(view.state.tr.insertText(text.replace(/[\r\n]+/g,' ')))
   return true
  }
  const html=event.clipboardData.getData('text/html')
  if(html){
   const clean=htmlPaste(html)
   if(clean.trim())return pasteList(editor,clean,'html')||editor.commands.insertContent(clean,{contentType:'html'})
  }
  const t=text
  if(!t)return false
  const md=markdownTasks(t)
  return pasteList(editor,md,'markdown')||editor.commands.insertContent(md,{contentType:'markdown'})
 }},
 onUpdate:({editor})=>{r[rich]=editor.getJSON();r[key]=editor.getText();note.classList.toggle('empty',editor.isEmpty);touch(editor)}})
 note.classList.toggle('empty',editor.isEmpty);editors.push(editor)
 return editor.view.dom
 }
 return line.querySelector('.tiptap,select,input')||line
}
const visiblePositions=()=>Array.from($('list').querySelectorAll('.row'),line=>Number(line.dataset.pos))
$('copyColumn').onclick=async()=>{
 const col=state.columns.find(c=>c.id===$('copyColumn').dataset.field)
 const positions=visiblePositions()
 if(!positions.length)return
 try{
  await copyColumn(state,col,positions,extensions)
  $('fieldDialog').close()
  toast('已复制「'+col.title+'」的 '+positions.length+' 格')
 }catch{alert('复制失败，请检查浏览器剪贴板权限')}
}
$('list').addEventListener('paste',event=>{
 const cell=cells.cells[0]||event.target.closest('.row > .cell')
 if(!cell||!event.clipboardData)return
 if(cells.cells.length){event.preventDefault();event.stopPropagation()}
 if(cell.tagName==='TIME'&&cells.cells.length<2){toast('自动时间列只读');return}
 const file=Array.from(event.clipboardData.files).find(f=>f.type.startsWith('image/'))
 if(file&&!event.clipboardData.getData('text/html').includes('<table')){
  event.preventDefault();event.stopPropagation()
  const ed=editors.find(e=>cell.contains(e.view.dom))
  if(!ed||cells.cells.length>1){toast('请先点击一个文字格再粘贴图片');return}
  cells.clear()
  insertImage(ed,file,state,toast)
  return
 }
 const start=[...cell.parentElement.children].indexOf(cell)-1
 const mode=$('pasteMode').value
 if(mode==='auto'&&event.target.closest('.tiptap table'))return
 let grid
 try{
  grid=readGrid(event.clipboardData,mode,!!cells.cells.length)
  if(!grid&&cells.cells.length){
   const text=event.clipboardData.getData('text/plain')
   const html=event.clipboardData.getData('text/html')
   if(text||html)grid=[[{text,html}]]
  }
 }catch(e){event.preventDefault();event.stopPropagation();toast(e.message);return}
 if(!grid?.length)return
 event.preventDefault();event.stopPropagation()
 const positions=visiblePositions()
 const offset=positions.indexOf(Number(cell.parentElement.dataset.pos))
 if(offset<0)return
 try{
  const bounded=cells.cells.length>1
  const aligned=grid[0].some(c=>c.timestamp)&&grid[0].every((c,j)=>{
   const field=state.columns[start+j]?.id
   return field&&(['created','updated'].includes(field)?c.timestamp===field:!c.timestamp)
  })
  if(bounded){
   const {height,width}=selectionShape()
   const cols=grid[0].length
   if(!cols||grid.some(line=>line.length!==cols)||height%grid.length||width%cols){
    toast('粘贴尺寸与选区不匹配，请重新框选或只点起始格');return
   }
   if(cells.cells.every(c=>c.tagName==='TIME')){toast('自动时间列只读');return}
   grid=Array.from({length:height},(_,i)=>Array.from({length:width},(_,j)=>grid[i%grid.length][j%cols]))
  }
  const {next,width,added}=applyGrid(state,grid,start,positions.slice(offset),extensions,now(),bounded||aligned)
  state=next
  const skipped=aligned||bounded&&cells.cells.some(c=>c.tagName==='TIME')
  if(!bounded)folded.clear()
  lastInput=null
  save();draw(bounded?undefined:state.rows[positions[offset]])
  toast('已粘贴 '+grid.length+' 行 × '+width+' 列'+(added?'，新增 '+added+' 行':'')+(skipped?'，已跳过自动时间列':'')+' · 可撤销')
 }catch(err){toast(err.message||'格式识别失败，未粘贴')}
},true)
$('list').addEventListener('click',event=>{
 const link=event.target.closest('.tiptap a[href]')
 if(!link)return
 event.preventDefault()
 if((event.ctrlKey||event.metaKey)&&['http:','https:'].includes(link.protocol)){
  window.open(link.href,'_blank','noopener,noreferrer')
 }
})
// Keep working in the source group instead of following the moved record.
function redrawAfterMove(line){
 const sc=$('head').parentElement
 const {scrollTop,scrollLeft}=sc
 const atBottom=scrollTop>0&&sc.scrollHeight-sc.clientHeight-scrollTop<2
 const next=line.nextElementSibling
 const anchor=next?.matches('.row')?next:line.previousElementSibling
 const pos=anchor?.dataset.pos
 const top=(anchor===next?line:anchor)?.getBoundingClientRect().top
 draw()
 sc.scrollLeft=scrollLeft
 const remaining=pos&&$('list').querySelector('.row[data-pos="'+pos+'"]')
 if(atBottom)sc.scrollTop=sc.scrollHeight
 else if(remaining)sc.scrollTop+=remaining.getBoundingClientRect().top-top
 else sc.scrollTop=scrollTop
}
function draw(target,focus=false){
 renderSpacing()
 cells.clear()
 updateFormatBar(null)
 choices=Object.fromEntries(state.columns.filter(c=>c.type==='select').map(c=>[c.id,[...c.options,'']]))
 header(state,(added,moved)=>{
  if(!moved)folded.clear()
  save();draw()
  if(moved===true)toast('已调整列顺序 · 可撤销')
  if(moved==='deleted')toast('已删除列 · 可撤销')
  if(added){const sc=$('head').parentElement;sc.scrollLeft=sc.scrollWidth}
 })
 editors.forEach(e=>e.destroy());editors=[]
 const field=state.group,q=$('query').value.trim().toLowerCase()
 const rows=state.rows.filter(r=>state.columns.map(c=>r[c.id]).join(' ').toLowerCase().includes(q))
 $('total').textContent=(q?rows.length+' / ':'')+state.rows.length+' 条记录'
 $('group').value=field;$('reverse').textContent=state.reverse?'↓ 选项倒序':'↑ 选项顺序'
 for(const id of ['collapse','expand','reverse'])$(id).disabled=!field
 const list=$('list');list.replaceChildren()
 let dest
 const keys=field?[...choices[field]]:['']
 if(state.reverse)keys.reverse()
 for(const v of keys){
  const items=rows.filter(r=>!field||r[field]===v)
  if(!items.length)continue
  const box=el(list,'section')
  if(field){
   const h=el(box,'div','group');h.tabIndex=0;h.role='button'
   el(h,'span','muted',folded.has(v)?'▸':'▾');paintTag(el(h,'span',tag(field,v),v||'未设置'),state.columns.find(c=>c.id===field),v);el(h,'span','muted',items.length+' 条')
   h.onclick=()=>{folded.has(v)?folded.delete(v):folded.add(v);draw()}
   h.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();h.click()}}
   if(folded.has(v))continue
  }
  items.forEach((r,i)=>{const input=row(box,r,i);if(r===target)dest=input})
  el(el(box,'div','addRow'),'button','add','＋  添加行').onclick=()=>add(field,v)
 }
 if(!rows.length){
  const box=el(list,'section')
  if(q)el(box,'div','group','没有匹配的记录')
  el(box,'button','add','＋  添加行').onclick=()=>add()
 }
 if(dest){const sc=$('head').parentElement
  const x=sc.scrollLeft
  dest.scrollIntoView({block:'center',container:'nearest',inline:'nearest'})
  sc.scrollLeft=focus?0:x
  if(focus)dest.focus();else dest.closest('.row').animate([{backgroundColor:'var(--flash)'},{backgroundColor:'transparent'}],1200)}
}
const themeSelect=$('theme')
themeSelect.value=document.documentElement.dataset.theme
themeSelect.onchange=async()=>{
 const root=document.documentElement,previous=root.dataset.theme
 root.dataset.theme=themeSelect.value
 renderTheme()
 themeSelect.disabled=true
 try{
  const res=await fetch('/theme',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({theme:themeSelect.value})})
  if(!res.ok)throw Error()
 }catch{
  root.dataset.theme=themeSelect.value=previous
  renderTheme()
  toast('外观未保存，已恢复原设置')
 }finally{themeSelect.disabled=false}
}
$('query').oninput=()=>draw()
$('group').onchange=e=>{state.group=e.target.value;folded.clear();save();draw()}
$('reverse').onclick=()=>{state.reverse=!state.reverse;save();draw()}
$('collapse').onclick=()=>{folded=new Set(choices[state.group]);draw()}
$('expand').onclick=()=>{folded.clear();draw()}
$('backup').onclick=()=>{
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));a.download=boardName+'-'+now().replace(/\D/g,'')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)
}
$('restore').onclick=()=>$('file').click()
$('file').onchange=async e=>{
 const f=e.target.files[0];if(!f)return
 e.target.value=''
 try{
  const data=JSON.parse(await f.text())
  normalize(data)
  if(confirm('用备份中的 '+data.rows.length+' 条记录替换当前表格？')){state=data;folded.clear();$('query').value='';save();draw()}
 }catch{toast('无法导入，请选择本表导出的 JSON 备份')}
}
start()
