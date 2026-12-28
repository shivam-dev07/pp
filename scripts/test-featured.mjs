import { dispatch } from '../apps/server/src/party-tables.js'
function ensure(value,label){if(!value)throw Error(label)}
for(const g of [0,1,2,3,4]){
 const people=Array.from({length:499},(_,i)=>({seat:i+1,name:'Guest '+i,connected:true,id:String(i)}))
 const host={seat:0,id:'host'},room={members:new Map([host,...people].map(p=>[p.id,p]))}
 const send=(p,body={})=>dispatch(room,p,body,()=>String(g))
 ensure(!send(people[0],{action:'open',g}).id,'guest started game')
 const status=send(host,{action:'open',g})
 ensure(status.results.reduce((a,x)=>a+x.scores.length,0)>=499,'missing seats')
 const p=people[0],v=send(p)
 ensure(v.table&&v.data.g===g,'missing frame')
 const peers=people.filter(q=>send(q).table===v.table)
 const apply=(q,i,val='hello')=>{const a=send(q);return send(q,{id:a.id,action:'play',index:i,value:val,rev:a.rev})}
 if(g===0){
  ensure(v.choices.length===1,'answer leak')
  const buzzer=apply(p,0)
  ensure(buzzer.choices.length===4,'buzz failed')
  const other=peers.find(q=>q!==p)
  ensure(send(other).choices.length===0,'second buzz')
  ensure(send(other,{action:'play',id:v.id,index:0,rev:v.rev}).error,'stale buzz')
 }
 if(g===1){
  for(const q of peers)apply(q,0,'line-'+q.id)
  ensure(!send(p).choices.includes('line-'+p.id),'own line on ballot')
  for(const q of peers)apply(q,0)
  ensure(send(p).data.round===2,'no second round')
  ensure(send(p).scores.reduce((sum,x)=>sum+x[1],0)===100*peers.length,'vote count')
 }
 if(g===2||g===4){
  ensure(JSON.stringify(send(p).data.cards)===JSON.stringify(v.data.cards),'hand lost')
  ensure(!send(host).data&&!v.deck&&!v.ps,'hand leak')
  if(g===2)ensure(v.data.dealer[1]==='?','dealer card visible')
 }
 if(g===3&&peers.length===2){
  const [a,b]=peers.sort((x,y)=>send(x).data.me-send(y).data.me)
  for(let i=0;i<7;i++)apply(i%2?b:a,i%2)
  ensure(send(a).data.win.length===4&&send(a).done,'vertical win')
 }
 ensure(!send(host,{action:'close',id:v.id}).id,'close failed')
}
console.log('Five featured games passed')