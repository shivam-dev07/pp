import {createNight,move,view,dispatch} from '../apps/server/src/party-tables.js'
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
for(const count of [3,7,13,499]){
 const people=Array.from({length:count},(_,i)=>({id:String(i),name:'P'+i}))
 for(let g=0;g<29;g++){
  const ts=createNight(g,people,'test').tables
  check(ts.flatMap(t=>t.ps).filter(p=>p.id!=='cpu').length===count,'seating')
  for(const t of [ts[0],ts.at(-1)]){
   for(let k=0;!t.done&&k<250;k++){
    const p=t.ps.find(x=>view(t,x).choices.length)
    check(p,'stalled '+g)
    const a=view(t,p),j=Math.floor(Math.random()*a.choices.length)
    const value=a.input==='draw'?'1'.repeat(400):'hello'
    check(move(t,p,j,value,a.rev),'move '+g)
    check(!move(t,p,j,value,a.rev),'replayed '+g)
   }
   check(t.done,'timeout '+g)
  }
 }
}
const host={seat:0}, guest={seat:1,id:'a',name:'Ada',connected:true}
const room={members:new Map([[0,host],[1,guest],[2,{...guest,id:'b',seat:2,name:'Bob'}]])}
const open={action:'open',g:13}
check(!dispatch(room,guest,open,()=>1).id,'guest opened')
check(dispatch(room,host,open,()=>1).id===1,'host failed')
const v=dispatch(room,guest,{},()=>1)
check(!v.ps&&!v.deck&&!v.hand&&v.board.split(' ').length===5,'hand projection')
check(dispatch(room,guest,{action:'close',id:1},()=>1).id===1,'guest closed')
console.log('Table checks passed')