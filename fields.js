const $=id=>document.getElementById(id)
const defaults=[
 {id:'name',title:'需求',type:'text'},
 {id:'p',title:'优先级',type:'select',options:['p0','p1','p2','p3']},
 {id:'s',title:'进度',type:'select',options:['构思/调研','写prd，未评审','已评审，待开发','开发中','测试中','已上线','暂缓']},
 {id:'note',title:'详情 / 节奏',type:'text'},
 {id:'updated',title:'最后修改时间',type:'time'},
 {id:'created',title:'创建时间',type:'time'}
]
export function normalize(data){
 if(!data.columns?.length)data.columns=structuredClone(defaults)
 const cols=data.columns
 if(!Array.isArray(cols)||!Array.isArray(data.rows)||typeof data.reverse!=='boolean'||cols.length<6||new Set(cols.map(c=>c.id)).size!==cols.length)throw Error()
 if(defaults.some(d=>!cols.some(c=>c.id===d.id&&c.type===d.type)))throw Error()
 for(const c of cols){
  const custom=!defaults.some(d=>d.id===c.id)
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
function option(value=''){
 const line=document.createElement('div'),input=document.createElement('input'),remove=document.createElement('button')
 line.className='flex'
 input.value=value;input.dataset.original=value;input.placeholder='输入选项名称';input.maxLength=60
 remove.type='button';remove.className='plain';remove.textContent='×';remove.title='移除选项'
 remove.onclick=()=>line.remove()
 line.append(input,remove);$('options').append(line)
 return input
}
function edit(state,col,commit){
 const type=$('fieldType'),title=$('fieldTitle'),dialog=$('fieldDialog')
 $('copyColumn').hidden=!col
 $('copyColumn').dataset.field=col?.id||''
 $('fieldHeading').textContent=col?'编辑列':'新增列'
 $('fieldError').textContent=''
 title.value=col?.title||''
 type.value=col?.type||'text';type.disabled=!!col
 $('options').replaceChildren()
 col?.options?.forEach(v=>option(v))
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
   next.options=inputs.map(i=>i.value.trim())
   if(!inputs.length||next.options.includes(''))return fail('请至少保留一个选项，并填写每个选项名称')
   if(new Set(next.options).size!==inputs.length)return fail('选项名称不能重复')
   const changes=new Map(inputs.map(i=>[i.dataset.original,i.value.trim()]))
   const used=state.rows.filter(r=>r[next.id]&&!changes.has(r[next.id]))
   if(used.length)return fail('「'+used[0][next.id]+'」仍有需求使用，请先更改这些需求的选项，或取消后重新编辑')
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
export function header(state,commit){
 const head=$('head'),scroll=head.parentElement,group=$('group')
 const widths={text:255,time:232,select:166}
 const fixed={name:'minmax(230px,1.18fr)',p:'95px',s:'153px',note:'minmax(250px,1.7fr)',updated:'154px',created:'154px'}
 const tracks=state.columns.map(c=>fixed[c.id]||widths[c.type]+'px')
 const extra=state.columns.filter(c=>c.id.startsWith('c_')).reduce((w,c)=>w+widths[c.type],0)
 scroll.style.setProperty('--width',1122+extra+'px')
 scroll.style.setProperty('--tracks','44px '+tracks.join(' ')+' 38px')
 bindDrag(head,state,commit)
 head.replaceChildren();group.replaceChildren()
 const index=document.createElement('div');index.className='num';index.textContent='#';head.append(index)
 for(const c of state.columns){
  const b=document.createElement('button'),span=document.createElement('span')
  b.draggable=true;b.dataset.field=c.id
  span.textContent=c.title;b.append(span);b.title='编辑列 · '+c.title;b.onclick=()=>edit(state,c,commit);head.append(b)
  if(c.type==='select')group.add(new Option('按'+c.title+'分组',c.id))
 }
 group.add(new Option('不分组',''))
 const plus=document.createElement('button')
 plus.id='newField';plus.title='新增列';plus.ariaLabel='新增列';plus.textContent='＋'
 plus.onclick=()=>edit(state,null,commit);head.append(plus)
}
