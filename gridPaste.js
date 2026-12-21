import {Editor} from '@tiptap/core'
import {htmlPaste} from './rich.js'

export function markdownTasks(text){
 let fence=''
 return text.replace(/\r\n?/g,'\n').split('\n').map(line=>{
  const marker=line.match(/^\s*(```|~~~)/)?.[1]
  if(marker){fence=fence===marker?'':fence||marker;return line}
  return fence?line:line.replace(/^([ \t]*)(?:[-*+] )?\[([ xX]?)\] [ \t]*/,(_,indent,x)=>indent+'- ['+(x.toLowerCase()||' ')+'] ')
 }).join('\n')
}

// A spreadsheet quotes cells containing tabs, line breaks and double quotes.
function tabular(text){
 const rows=[]
 let row=[],value='',quoted=false,closed=false
 for(let i=0;i<text.length;i++){
  const c=text[i]
  if(quoted){
   if(c!=='"')value+=c
   else if(text[i+1]==='"'){value+='"';i++}
   else {quoted=false;closed=true}
  }else if(c==='\t'||c==='\n'){
   row.push({text:value});value='';closed=false
   if(c==='\n'){rows.push(row);row=[]}
  }else if(closed)return null
  else if(c==='"'&&!value)quoted=true
  else value+=c
 }
 if(quoted)return null
 if(value||row.length||closed){row.push({text:value});rows.push(row)}
 return rows
}
function cellText(cell){
 const copy=cell.cloneNode(true)
 for(const br of copy.querySelectorAll('br'))br.replaceWith('\n')
 for(const block of copy.querySelectorAll('div,p,li'))if(block.nextSibling)block.after('\n')
 return copy.textContent.replace(/\u00a0/g,' ').replace(/\r\n?/g,'\n')
}
function tableRows(table){
 const grid=[]
 for(const [i,row] of Array.from(table.rows).entries()){
  const line=grid[i]??=[]
  let j=0
  for(const cell of row.cells){
   while(line[j]!==undefined)j++
   if(cell.rowSpan>1||cell.colSpan>1||cell.rowSpan===0)throw Error('请先取消合并单元格，再批量粘贴')
   line[j++]={timestamp:cell.dataset.timestamp,text:cellText(cell),html:cell.innerHTML,style:cell.style,original:table.hasAttribute('data-board')}
  }
 }
 return grid.filter(r=>r.length)
}
const mdBlock=/^\s*(?:\d+[.)]\s|[-+*]\s|\[[ xX]?\] |#{1,6}\s|>|~~~|```)/m
const mdInline=/\*\*|__|~~|\[[^\]]+\]\(|`|(?:^|\s)\*[^*]+\*/
export function readGrid(data,mode,selected=false){
 if(mode==='single')return null
 const html=data.getData('text/html')
 const text=data.getData('text/plain').replace(/\r\n?/g,'\n')
 const temp=document.createElement('template')
 temp.innerHTML=html
 const table=temp.content.querySelector('table')
 if(table){
  const rows=tableRows(table)
  if(selected&&rows.length)return rows
  if(rows.length===1&&rows[0].length===1&&mode==='auto'&&/^https?:\/\/\S+$/i.test(text.trim()))return null
  if(rows.length>1||rows[0]?.length>1||table.hasAttribute('data-board'))return rows
  return null
 }
 if(!text)return null
 const lines=text.replace(/\n$/,'').split('\n')
 const split=line=>line.trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(s=>({text:s.trim().replace(/\\\|/g,'|').replace(/<br\s*\/?>/gi,'\n')}))
 if(lines.length>1&&lines[0].includes('|')&&lines[1].includes('|')&&split(lines[1]).every(c=>/^:?-{3,}:?$/.test(c.text))){
  return lines.slice(2).filter(l=>l.trim()).map(split)
 }
 const cells=tabular(text)
 if(!cells)return mode==='rows'?lines.map(text=>[{text}]):null
 if(cells.some(r=>r.length>1)){
  if(mode==='auto'&&mdBlock.test(text)&&cells.some(r=>r.length!==cells[0].length))return null
  return cells
 }
 if(cells.length<2)return null
 if(mode==='rows'||cells.some(r=>r[0].text.includes('\n')))return cells
 if(mdBlock.test(text)||temp.content.querySelector('ol,ul,li,blockquote,pre,mark,a,strong,b,[data-slate-string]'))return null
 return cells
}
export const richId=id=>id==='name'?'c_name_rich':id==='note'?'rich':id+'_rich'
// Keep inline styles from spreadsheet spans when the same cell contains Markdown.
function restoreInlineStyles(editor,html,source){
 const md=editor.getJSON()
 editor.commands.setContent(htmlPaste(html),{contentType:'html',emitUpdate:false})
 const marks=[]
 let offset=0
 editor.state.doc.descendants(n=>{
  if(!n.isText)return
  const i=source.indexOf(n.text,offset)
  if(i<0)return
  offset=i+n.text.length
  if(n.marks.length)marks.push({from:i,to:offset,marks:n.marks})
 })
 editor.commands.setContent(md,{emitUpdate:false})
 if(!marks.length)return
 offset=0
 const tr=editor.state.tr
 editor.state.doc.descendants((n,pos)=>{
  if(!n.isText)return
  const i=source.indexOf(n.text,offset)
  if(i<0)return
  offset=i+n.text.length
  for(const range of marks){
   const start=Math.max(range.from,i),end=Math.min(range.to,offset)
   if(start>=end)continue
   for(const mark of range.marks)if(!mark.type.isInSet(n.marks))tr.addMark(pos+start-i,pos+end-i,mark)
  }
 })
 editor.view.dispatch(tr)
}
function formatted(editor,cell){
 const t=cell.text
 const structured=/<(?:ol|ul|li|table|input|img|pre|h[1-6]|blockquote)\b|role=["']checkbox/i.test(cell.html||'')
 const styled=/<(?:a|strong|em|b|u|i|s|mark|font|code)\b|style=/i.test(cell.html||'')
 const useHTML=cell.html&&(cell.original||structured||(!mdBlock.test(t)&&!mdInline.test(t)&&(styled||!t.includes('\n'))))
 if(useHTML)editor.commands.setContent(htmlPaste(cell.html),{contentType:'html',emitUpdate:false})
 else {
  editor.commands.setContent(markdownTasks(t),{contentType:'markdown',emitUpdate:false})
  if(styled)restoreInlineStyles(editor,cell.html,t)
 }
 const style=cell.style
 if(style&&!cell.original&&t.trim()){
  const chain=editor.chain().selectAll()
  if(style.color)chain.setColor(style.color)
  if(style.backgroundColor)chain.setBackgroundColor(style.backgroundColor)
  if(style.fontWeight==='bold'||Number(style.fontWeight)>=600)chain.setBold()
  if(style.fontStyle==='italic')chain.setItalic()
  if(style.textDecorationLine.includes('underline'))chain.setUnderline()
  chain.run()
 }
 return editor.getJSON()
}
function dateValue(text){
 if(!text)return ''
 const m=text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d\d)(?::(\d\d))?)?$/)
 if(!m)return null
 const input=document.createElement('input');input.type='datetime-local'
 const [,y,month,d,h,min,sec]=m.map(v=>(v||'0').padStart(2,'0'))
 input.value=y+'-'+month+'-'+d+'T'+h+':'+min+':'+sec
 return input.value||null
}
export function applyGrid(state,grid,start,positions,extensions,stamp,bounded=false){
 // Mutate only a draft. Group membership may change during the paste.
 const next=structuredClone(state)
 // System timestamps form a boundary. Keep the pasted rectangle contiguous.
 const columns=[]
 for(const col of next.columns.slice(start)){
  if(!bounded&&['updated','created'].includes(col.id))break
  columns.push(col)
 }
 const width=Math.max(...grid.map(line=>line.length))
 const added=grid.length-positions.length
 let serial=1
 while(columns.length<width){
  while(next.columns.some(c=>c.title==='文字列 '+serial))serial++
  const col={id:'c_'+crypto.randomUUID(),title:'文字列 '+serial++,type:'text'}
  next.columns.splice(start+columns.length,0,col);columns.push(col)
  for(const row of next.rows)row[col.id]=''
 }
 const group=state.group,anchor=state.rows[positions.at(-1)]
 const editor=new Editor({extensions,content:''})
 try{
  for(const [i,line] of grid.entries()){
   let row=next.rows[positions[i]]
   if(!row){
    row={name:'',note:'',p:'',s:next.columns.find(c=>c.id==='s')?.options[0]||'',created:stamp,updated:stamp}
    for(const col of next.columns)if(col.id.startsWith('c_'))row[col.id]=''
    if(group)row[group]=anchor[group]
    next.rows.push(row)
   }
   for(const [j,cell] of line.entries()){
    const col=columns[j],id=col.id,t=cell.text.trim()
    if(id==='updated'||id==='created')continue
    if(col.type==='select'){
     if(t&&!col.options.includes(t))col.options.push(t)
     row[id]=t
    }else if(col.type==='time'){
     const date=dateValue(t)
     if(date===null)throw Error('第 '+(i+1)+' 行「'+col.title+'」日期无效，未粘贴')
     row[id]=date
    }else{
     row[richId(id)]=formatted(editor,cell)
     row[id]=editor.getText()
    }
   }
   row.updated=stamp
  }
 }finally{editor.destroy()}
 if(new Blob([JSON.stringify(next)]).size>15999000)throw Error('内容超出本地保存上限，未粘贴')
 return {next,width,added:Math.max(0,added)}
}
export async function copyColumn(state,col,positions,extensions){
 const table=document.createElement('table')
 table.dataset.board='1'
 const lines=[]
 const editor=new Editor({extensions,content:''})
 try{
  for(const i of positions){
   const row=state.rows[i],cell=table.insertRow().insertCell()
   let text=row[col.id]||''
   const rich=row[richId(col.id)]
   if(rich||col.id==='note'){
    editor.commands.setContent(rich||text,{contentType:rich?'json':'markdown',emitUpdate:false})
    cell.innerHTML=editor.getHTML()
    text=editor.getMarkdown()
   }else cell.textContent=text
   lines.push(/[\t\r\n"]/.test(text)?'"'+text.replace(/"/g,'""')+'"':text)
  }
 }finally{editor.destroy()}
 const item=new ClipboardItem({'text/plain':new Blob([lines.join('\n')],{type:'text/plain'}),'text/html':new Blob([table.outerHTML],{type:'text/html'})})
 await navigator.clipboard.write([item])
}
