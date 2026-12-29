import {race, stepRace} from '../apps/server/src/sunset-engine.mjs'
import {dispatch, hasTables} from '../apps/server/src/party-tables.js'
import {attachRacing} from '../apps/server/src/sunset-server.mjs'
function check(value,label){if(!value)throw Error(label)}
const r=race([])
for(let i=0;i<11000&&!r.finished;i++) stepRace(r,[],1/60)
check(r.finished&&new Set(r.order).size===6,'six finishers')
const hit=race([])
hit.time=10
Object.assign(hit.cars[1],{z:2401,x:1,v:38})
hit.shots.push({i:0,z:2399,x:1,life:1})
stepRace(hit,hit.cars.map(()=>({})),1/60)
check(hit.cars[1].hit>0&&!hit.shots.length,'rocket across start line')
const members=Array.from({length:14},(_,seat)=>({id:String(seat),seat,name:'P'+seat,connected:true}))
const room={status:'lobby',members:new Map(members.map(p=>[p.id,p]))}
const send=(i,body={})=>dispatch(room,members[i],body,()=> 'event')
check(!send(1,{action:'open',g:5}).id,'host only')
check(send(0,{action:'open',g:5}).racing&&hasTables(room),'race starts')
check(send(3).heat===3&&send(4).heat===1,'heat allocation')
let auth,join
const ns={use(fn){auth=fn},on(_,fn){join=fn}}
const cleanup=attachRacing({of:()=>ns},{get:()=>room,all:()=>[room],verifyToken:p=>({ok:room.members.has(p),claims:{p}})})
function connect(token){
 const handlers={}
 const s={handshake:{auth:{token,id:'event'}},on(k,fn){handlers[k]=fn},disconnect(){handlers.disconnect()},handlers,volatile:{emit(){}}}
 auth(s,err=>{if(!err)join(s)})
 return s
}
check(!connect('unknown').run,'invalid session')
const s=connect('1'),other=connect('4'),host=connect('0')
check(s.run===other.run&&host.index===-1,'shared track')
s.handlers.drive({steer:999,fire:true})
check(s.run.inputs[0].steer===0&&s.run.inputs[0].fire,'input validation')
other.handlers.drive({steer:1})
check(s.run.inputs[1].steer===1,'second driver')
s.disconnect()
check(s.run.inputs[0]===null,'bot takeover')
check(connect('1').index===0,'seat restored')
send(1,{action:'close',id:'event'})
check(hasTables(room),'guest cannot close')
send(0,{action:'close',id:'event'})
check(!hasTables(room)&&!s.run.connections.size,'cleanup')
cleanup()
console.log('Sunset Relay checks passed',r.time,r.order)
