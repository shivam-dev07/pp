import {garage, enter, leave, launch, drive, advanceGrid, roster} from './sunset-engine.mjs'

const sessions=new WeakMap()
export const running=room=>sessions.has(room)

export function raceRequest(room,member,body,id){
 let e=sessions.get(room)
 const host=member.seat===0
 if(host&&body.action==='close'&&e&&body.id===e.id){e.stop();return {}}
 if(host&&body.action==='open'){
  if(e)return {error:'End the race first.'}
  if(body.g!==6)return {}
  const grid=garage(),clients=new Map()
  let prev=performance.now(),acc=0,tick=0
  function broadcast(){
   const lobby=grid.state?null:roster(grid)
   for(const [key,s] of clients){
    const seat=grid.drivers.findIndex(p=>p.id===key)
    if(!grid.state)s.emit('garage',{drivers:lobby,seat})
    else if(seat>=0||s.data.host)s.volatile.emit('frame',{race:grid.state,seat})
    else s.emit('closed','Grid locked. Join the next race.')
   }
  }
  const timer=setInterval(()=>{
   if(room.status!=='lobby'||managerGone(room)||++tick>30*1800){e.stop();return}
   const now=performance.now()
   for(const [key,s] of clients){
    const m=room.members.get(key)
    if(!m?.connected||m.kicked)s.disconnect(true)
   }
   acc+=Math.min(.15,(now-prev)/1000);prev=now
   while(acc>=1/60){advanceGrid(grid,now,1/60);acc-=1/60}
   if(tick%(grid.state&&!grid.state.finished?2:30)===0)broadcast()
  },1000/30)
  timer.unref()
  e={id:id(),clients,grid,broadcast,stop(){
   sessions.delete(room);clearInterval(timer)
   for(const s of clients.values())s.disconnect(true)
  }}
  sessions.set(room,e)
 }
 if(!e)return {}
 if(!host&&!e.grid.drivers.some(p=>p.id===member.id)&&(e.grid.state||e.grid.drivers.length>=20))
  return {id:e.id,waiting:true,name:'Sunset Relay'}
 return {id:e.id,racing:true,name:'Sunset Relay'}
}
function managerGone(room){return !room.members.size}

export function attachRacing(io,manager){
 const ns=io.of('/sunset')
 ns.use((s,next)=>{
  const {token,id}=s.handshake.auth||{}
  const valid=typeof token==='string'&&manager.verifyToken(token)
  if(!valid?.ok)return next(Error('Session expired'))
  const room=manager.get(valid.claims.r)
  const member=room?.members.get(valid.claims.p)
  const e=sessions.get(room)
  if(!e||id!==e.id||!member?.connected||member.kicked)return next(Error('No race'))
  s.data={e,member,host:member.seat===0}
  next()
 })
 ns.on('connection',s=>{
  const {e,member,host}=s.data,key=member.id,g=e.grid
  e.clients.get(key)?.disconnect(true)
  e.clients.set(key,s)
  let last=-Infinity
  s.on('garage',u=>{
   if(e.clients.get(key)!==s||performance.now()-last<200)return
   last=performance.now()
   if(host&&u?.action==='start')launch(g)
   else if(!host&&u?.action==='join'){
    const err=enter(g,key,member.name,u.paint,u.stripe)
    if(err)s.emit('closed',err)
   }
   e.broadcast()
  })
  s.on('drive',u=>{
   if(host||!g.state||e.clients.get(key)!==s)return
   drive(g,g.drivers.findIndex(p=>p.id===key),u,performance.now())
  })
  s.on('disconnect',()=>{
   if(e.clients.get(key)!==s)return
   e.clients.delete(key);leave(g,key)
  })
  e.broadcast()
 })
 return ()=>{for(const room of manager.all())sessions.get(room)?.stop()}
}
