import {richId} from './gridPaste.js'
const $=id=>document.getElementById(id)
const defaults=[
 {id:'name',title:'名称',type:'text'},
 {id:'p',title:'优先级',type:'select',options:['p0','p1','p2','p3']},
 {id:'s',title:'进度',type:'select',options:['构思/调研','写prd，未评审','已评审，待开发','开发中','测试中','已上线','暂缓']},
 {id:'note',title:'详情 / 节奏',type:'text'},
 {id:'updated',title:'最后修改时间',type:'time'},
 {id:'created',title:'创建时间',type:'time'}
]
export function normalize(data){
 if(!data.columns?.length)data.columns=structuredClone(defaults)
 const cols=data.columns
 if(!Array.isArray(cols)||!Array.isArray(data.rows)||typeof data.reverse!=='boolean'||!cols.length||new Set(cols.map(c=>c.id)).size!==cols.length)throw Error()
 // Keep legacy storage slots available when importing a minimal board into board 1.
 for(const row of data.rows)for(const field of defaults)row[field.id]??=''
 for(const c of cols){
  const builtin=defaults.find(d=>d.id===c.id)
  if(builtin&&builtin.type!==c.type)throw Error()
  const custom=!builtin
  if(!Number.isFinite(c.width)||c.width<70||c.width>2400)delete c.width
  if(typeof c.title!=='string'||!c.title.trim()||!['text','select','time'].includes(c.type))throw Error()
  if(custom&&!/^c_[a-f0-9-]{36}$/.test(c.id))throw Error()
  if(c.type==='select'&&(!Array.isArray(c.options)||!c.options.length||c.options.some(v=>typeof v!=='string'||!v.trim())||new Set(c.options).size!==c.options.length))throw Error()
  for(const r of data.rows){
   if(custom)r[c.id]??=''
   if(typeof r[c.id]!=='string'||(c.type==='select'&&r[c.id]&&!c.options.includes(r[c.id])))throw Error()
  }
 }
 if(data.group!==''&&!cols.some(c=>c.id===data.group&&c.type==='select'))throw Error()
 return data
}
const palette=[
 '#eef1f7','#e1ecff','#dff3ff','#d9f4ec','#e1f4d9','#fff2bb','#fff0da','#ffe5de','#fce3ef','#eee7ff',
 '#d9dfeb','#c6d9f3','#bce4fa','#afe4de','#b4eacd','#ffde70','#ffdaa9','#fac9bd','#f6c4df','#e0cfff',
 '#747b87','#7eb1ff','#65c1ee','#71bfb4','#67cc70','#f9c700','#ffb337','#fa7152','#e671b3','#a388ee',
 '#354159','#487bc1','#269fdf','#008d80','#16b96c','#e4b300','#ed9100','#ef502b','#df4191','#9161ff'
]
function colorIndex(col,i){
 const saved=col?.colors?.[i]
 if(Number.isInteger(saved)&&palette[saved])return saved
 if(col?.id==='p')return [30,10,0,0][i]??i%10
 return [6,7,9,3,1,4,0,5,8,2][i%10]
}
function paint(el,index){
 const bg=palette[index]
 const [r,g,b]=bg.slice(1).match(/../g).map(s=>(parseInt(s,16)/255)**2.2)
 el.style.backgroundColor=bg
 el.style.color=.2126*r+.7152*g+.0722*b<.19?'white':'#152034'
}
export function paintTag(el,col,value){
 const i=col.options.indexOf(value)
 if(i>=0)paint(el,colorIndex(col,i))
 else {el.style.backgroundColor='';el.style.color=''}
 return el
}
function swatch(input,index){
 const btn=document.createElement('button')
 btn.className='swatch';btn.type='button';btn.textContent='⌄';btn.title='选择选项颜色'
 function set(i){input.dataset.color=i;paint(btn,i)}
 set(index)
 btn.onclick=()=>{
  const box=$('palette')
  box.replaceChildren()
  palette.forEach((color,i)=>{
   const item=document.createElement('button')
   item.type='button';item.title=color;item.style.backgroundColor=color
   item.setAttribute('aria-pressed',String(i===Number(input.dataset.color)))
   item.onclick=()=>{set(i);box.hidePopover();btn.focus()}
   box.append(item)
  })
  box.showPopover()
  const rect=btn.getBoundingClientRect()
  box.style.left=Math.max(6,Math.min(rect.left,innerWidth-box.offsetWidth-8))+'px'
  box.style.top=(rect.bottom+box.offsetHeight+10<innerHeight?rect.bottom+5:rect.top-box.offsetHeight-5)+'px'
 }
 return btn
}
function fitColumns(scroll,columns,sizes,fill){
 const tracks=sizes.map((w,i)=>columns[i].id===fill?'minmax('+w+'px,1fr)':w+'px')
 scroll.style.setProperty('--tracks','44px '+tracks.join(' ')+' 38px')
 scroll.style.setProperty('--width',82+sizes.reduce((a,b)=>a+b,0)+'px')
}
function resizeHandle(b,state,col,scroll,commit){
 const grip=document.createElement('i')
 grip.className='grip';grip.title='拖动调整列宽'
 b.append(grip)
 grip.onclick=e=>{e.stopPropagation();e.preventDefault()}
 grip.onpointerdown=e=>{
  if(e.button!==0)return
  e.preventDefault();e.stopPropagation()
  b.draggable=false
  const start=e.clientX,idx=state.columns.indexOf(col)
  const sizes=Array.from($('head').querySelectorAll('[data-field]'),n=>Math.round(n.getBoundingClientRect().width))
  const fill=state.columns.find(c=>c.id!==col.id&&c.id==='note')?.id||state.columns.find(c=>c!==col)?.id
  const original=sizes[idx],old=scroll.style.cssText
  grip.setPointerCapture(e.pointerId)
  document.body.classList.add('resizing')
  grip.onpointermove=ev=>{
   sizes[idx]=Math.max(70,Math.min(2400,original+ev.clientX-start))
   fitColumns(scroll,state.columns,sizes,fill)
  }
  grip.onlostpointercapture=()=>{
   document.body.classList.remove('resizing')
   b.draggable=true
   grip.onpointermove=grip.onlostpointercapture=null
   if(original===sizes[idx]){scroll.style.cssText=old;return}
   state.columns.forEach((c,i)=>{c.width=sizes[i];c.fill=c.id===fill})
   commit(false,'width')
  }
 }
}
function option(value='',col){
 const line=document.createElement('div'),input=document.createElement('input'),remove=document.createElement('button')
 line.className='flex'
 input.value=value;input.dataset.original=value;input.placeholder='输入选项名称';input.maxLength=60
 remove.type='button';remove.className='plain';remove.textContent='×';remove.title='移除选项'
 remove.onclick=()=>line.remove()
 line.append(swatch(input,colorIndex(col,$('options').children.length)),input,remove);$('options').append(line)
 return input
}
function edit(state,col,commit){
 const type=$('fieldType'),title=$('fieldTitle'),dialog=$('fieldDialog')
 $('deleteColumn').hidden=!col
 $('deleteColumn').onclick=()=>{
  const last=state.columns.length===1
  if(state.group===col.id)state.group=''
  state.columns.splice(state.columns.indexOf(col),1)
  const replacement=last?{id:'c_'+crypto.randomUUID(),title:'名称',type:'text'}:null
  if(last)state.columns.push(replacement)
  for(const row of state.rows){
   if(col.id.startsWith('c_'))delete row[col.id]
   else row[col.id]=''
   if(col.type==='text')delete row[richId(col.id)]
   if(last)row[replacement.id]=''
  }
  dialog.close()
  commit(false,'deleted')
 }
 $('copyColumn').hidden=!col
 $('copyColumn').dataset.field=col?.id||''
 $('fieldHeading').textContent=col?'编辑列':'新增列'
 $('fieldError').textContent=''
 title.value=col?.title||''
 type.value=col?.type||'text';type.disabled=!!col
 $('options').replaceChildren()
 col?.options?.forEach(v=>option(v,col))
 type.onchange=()=>{
  $('optionBox').hidden=type.value!=='select'
  if(type.value==='select'&&!$('options').children.length)option()
 }
 type.onchange()
 $('moreOption').onclick=()=>option().focus()
 $('cancelField').onclick=()=>dialog.close()
 $('fieldForm').onsubmit=e=>{
  e.preventDefault()
  const fail=msg=>$('fieldError').textContent=msg
  const next={id:col?.id||'c_'+crypto.randomUUID(),title:title.value.trim(),type:type.value}
  if(!next.title)return fail('请填写列标题')
  if(state.columns.some(c=>c!==col&&c.title===next.title))return fail('列标题已使用，请换一个名称')
  if(next.type==='select'){
   const inputs=[...$('options').querySelectorAll('input')]
   next.colors=inputs.map(i=>Number(i.dataset.color))
   next.options=inputs.map(i=>i.value.trim())
   if(!inputs.length||next.options.includes(''))return fail('请至少保留一个选项，并填写每个选项名称')
   if(new Set(next.options).size!==inputs.length)return fail('选项名称不能重复')
   const changes=new Map(inputs.map(i=>[i.dataset.original,i.value.trim()]))
   const used=state.rows.filter(r=>r[next.id]&&!changes.has(r[next.id]))
   if(used.length)return fail('「'+used[0][next.id]+'」仍有记录使用，请先更改这些记录的选项，或取消后重新编辑')
   for(const r of state.rows)if(r[next.id])r[next.id]=changes.get(r[next.id])
  }
  if(col)Object.assign(col,next)
  else {
   state.columns.push(next)
   for(const r of state.rows)r[next.id]=''
  }
  dialog.close()
  commit(!col)
 }
 dialog.showModal();title.select()
}
function bindDrag(head,state,commit){
 let from=-1,slot=-1,marker
 const clear=()=>{
  marker?.removeAttribute('data-drop')
  head.querySelector('.moving')?.classList.remove('moving')
  from=slot=-1
 }
 head.ondragstart=e=>{
  const b=e.target.closest('[data-field]')
  if(!b)return
  from=state.columns.findIndex(c=>c.id===b.dataset.field)
  e.dataTransfer.effectAllowed='move'
  e.dataTransfer.setData('application/x-board-field',b.dataset.field)
  b.classList.add('moving')
 }
 head.ondragover=e=>{
  if(from<0)return
  e.preventDefault()
  e.dataTransfer.dropEffect='move'
  const buttons=[...head.querySelectorAll('[data-field]')]
  const target=e.target.closest('[data-field]')
  const i=buttons.indexOf(target)
  const bounds=target?.getBoundingClientRect()
  const after=target?e.clientX>=bounds.left+bounds.width/2:!!e.target.closest('#newField')
  slot=i<0?(after?buttons.length:0):i+Number(after)
  marker?.removeAttribute('data-drop')
  marker=target||buttons[after?buttons.length-1:0]
  marker.dataset.drop=after?'after':'before'
  const sc=head.parentElement,rect=sc.getBoundingClientRect()
  if(e.clientX>rect.right-45)sc.scrollLeft+=25
  if(e.clientX<rect.left+45)sc.scrollLeft-=25
 }
 head.ondragend=clear
 head.ondrop=e=>{
  if(from<0||slot<0)return
  e.preventDefault()
  const src=from,dest=slot-(slot>from?1:0)
  clear()
  if(src===dest)return
  const [field]=state.columns.splice(src,1)
  state.columns.splice(dest,0,field)
  commit(false,true)
 }
}
// A wide pinned column must leave enough room to reach the other fields.
let pinObserver
function watchPinnedColumn(scroll,first){
 pinObserver?.disconnect()
 function update(){
  scroll.classList.toggle('unpin',first.offsetWidth>scroll.clientWidth*0.6)
 }
 pinObserver=new ResizeObserver(update)
 pinObserver.observe(scroll)
 pinObserver.observe(first)
 update()
}
export function header(state,commit){
 const head=$('head'),scroll=head.parentElement,group=$('group')
 const widths={text:255,time:232,select:166}
 const fixed={name:'minmax(230px,1.18fr)',p:'95px',s:'153px',note:'minmax(250px,1.7fr)',updated:'154px',created:'154px'}
 const manual=state.columns.some(c=>c.width)
 if(manual){
  const fill=state.columns.find(c=>c.fill)?.id
  fitColumns(scroll,state.columns,state.columns.map(c=>c.width||widths[c.type]),fill)
 }else{
  const flexible=state.columns.some(c=>c.id==='name'||c.id==='note')
  const tracks=state.columns.map(c=>fixed[c.id]||(!flexible&&c.type==='text'?'minmax(255px,1fr)':widths[c.type]+'px'))
  const minimum=state.columns.reduce((sum,c)=>sum+({name:230,note:250,p:95,s:153,created:154,updated:154}[c.id]||widths[c.type]),82)
  scroll.style.setProperty('--width',minimum+'px')
  scroll.style.setProperty('--tracks','44px '+tracks.join(' ')+' 38px')
 }
 bindDrag(head,state,commit)
 head.replaceChildren();group.replaceChildren()
 const index=document.createElement('div');index.className='num';index.textContent='#';head.append(index)
 for(const c of state.columns){
  const b=document.createElement('button'),span=document.createElement('span')
  b.draggable=true;b.dataset.field=c.id
  span.textContent=c.title;b.append(span);b.title='编辑列 · '+c.title;b.onclick=()=>edit(state,c,commit);head.append(b)
  resizeHandle(b,state,c,scroll,commit)
  if(c.type==='select')group.add(new Option('按'+c.title+'分组',c.id))
 }
 group.add(new Option('不分组',''))
 const plus=document.createElement('button')
 plus.id='newField';plus.title='新增列';plus.ariaLabel='新增列';plus.textContent='＋'
 plus.onclick=()=>edit(state,null,commit);head.append(plus)
 watchPinnedColumn(scroll,head.querySelector('[data-field]'))
}
