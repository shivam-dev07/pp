import {race, stepRace, advanceGrid} from '../apps/server/src/sunset-engine.mjs'
import {dispatch,hasTables} from '../apps/server/src/party-tables.js'
import {attachRacing} from '../apps/server/src/sunset-server.mjs'
function check(ok,msg){if(!ok)throw Error(msg)}
const r=race([])
for(let i=0;i<14000&&!r.finished;i++)stepRace(r,[],1/60)
check(r.finished&&new Set(r.order).size===20,'20 finishers')
const near=race([],2)
near.time=100
near.cars[0].z=4799.3
near.cars[1].z=4799.8
near.cars.forEach(c=>c.v=55)
stepRace(near,[{},{}],1/60)
check(near.finished&&near.order[0]===1,'photo finish')
const tie=race([],2)
tie.time=90
tie.cars.forEach(c=>{c.z=4799.5;c.v=50})
stepRace(tie,[{},{}],1/60)
check(tie.order[0]===0,'exact tie uses grid order')
const dn=race([],2)
dn.time=209.99
dn.cars[1].z=4799.3;dn.cars[1].v=50
stepRace(dn,[{},{}],1/60)
check(dn.finished&&!dn.order.length,'no post-deadline win')
const hit=race([],2)
hit.time=10
Object.assign(hit.cars[1],{z:2401,x:1,v:38})
hit.shots.push({i:0,z:2399,x:1,life:1})
stepRace(hit,[{},{}],1/60)
check(hit.cars[1].hit>0&&!hit.shots.length,'rocket across start line')
const members=Array.from({length:22},(_,seat)=>({id:String(seat),seat,name:'P'+seat,connected:true}))
const room={status:'lobby',members:new Map(members.map(p=>[p.id,p]))}
const send=(i,body={})=>dispatch(room,members[i],body,()=> 'event')
check(!send(1,{action:'open',g:5}).id,'host only')
check(send(0,{action:'open',g:5}).racing&&hasTables(room),'open garage')
let auth,join
const ns={use(fn){auth=fn},on(_,fn){join=fn}}
const cleanup=attachRacing({of:()=>ns},{get:()=>room,all:()=>[room],verifyToken:p=>({ok:room.members.has(p),claims:{p}})})
function connect(token){
 const handlers={}
 const s={handshake:{auth:{token,id:'event'}},on(k,fn){handlers[k]=fn},disconnect(){handlers.disconnect()},handlers,volatile:{emit(){}},emit(){}}
 auth(s,err=>{if(!err)join(s)})
 return s
}
check(!connect('unknown').data,'invalid session')
const host=connect('0')
const peers=members.slice(1).map(m=>connect(m.id))
const g=host.data.e.grid
peers.forEach(s=>s.handlers.garage({action:'join',paint:'#123456',stripe:'bad'}))
check(g.drivers.length===20&&send(21).waiting&&!g.state,'cap')
host.handlers.garage({action:'start'})
check(g.state.cars.length===20&&g.state.cars[19].paint==='#123456'&&g.state.cars[0].stripe==='#ffffff','livery')
peers[0].handlers.drive({steer:999,fire:true,z:4801})
check(g.inputs[0].steer===0&&g.inputs[0].fire&&g.state.cars[0].z===0,'input validation')
peers[19].handlers.drive({steer:1})
check(g.inputs[19].steer===1,'last driver')
advanceGrid(g,performance.now()+1000,1/60)
check(g.inputs[19].brake,'input timeout')
peers[0].disconnect()
check(g.inputs[0].brake,'disconnected driver')
connect('1').handlers.drive({steer:-1})
check(g.inputs[0].steer===-1,'rejoin')
g.state.time=12
peers[1].handlers.drive({fire:true})
peers[1].handlers.drive({fire:false})
advanceGrid(g,performance.now(),1/60)
check(g.state.cars[1].cool>0,'short tap survives network batching')
send(1,{action:'close',id:'event'})
check(hasTables(room),'guest cannot close')
send(0,{action:'close',id:'event'})
check(!hasTables(room)&&!host.data.e.clients.size,'cleanup')
cleanup()
console.log('20-car checks passed',r.time,r.order)
