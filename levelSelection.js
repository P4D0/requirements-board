import {AllSelection,TextSelection} from '@tiptap/pm/state'

const previous=new WeakMap()
export function selectLevel(view,event){
 if(event.key.toLowerCase()!=='a'||!(event.metaKey||event.ctrlKey)||event.shiftKey||event.altKey||event.isComposing)return false
 const {doc,selection,tr}=view.state
 const {$head}=selection
 let next
 // Select just this item's text block. Its children and siblings are separate lines.
 if(previous.get(view)!==selection&&!(selection instanceof AllSelection)&&$head.depth>=2){
  const parent=$head.node(-1).type.name
  if($head.parent.isTextblock&&(parent==='taskItem'||(parent==='listItem'&&$head.node(-2).type.name==='orderedList'))){
   next=TextSelection.create(doc,$head.start(),$head.end())
  }
 }
 event.preventDefault()
 view.dispatch(tr.setSelection(next||new AllSelection(doc)))
 previous.set(view,view.state.selection)
 return true
}
