import { race, stepRace } from './sunset-engine.mjs'

const sessions = new WeakMap()
export const running = room => sessions.has(room)

export function raceRequest(room, member, body, id) {
  let event = sessions.get(room)
  const host = member.seat === 0
  if (host && body.action === 'close' && event?.id === body.id && event) {
    event.stop()
    return {}
  }
  if (host && body.action === 'open' && body.g === 5 && !event) {
    const players = [...room.members.values()].filter(p => p.seat !== 0 && p.connected && !p.kicked)
    if (!players.length) return {error:'Invite a driver first.'}
    const heats = Array.from({length:Math.ceil(players.length/6)},()=>[])
    players.forEach((p,i)=>heats[i%heats.length].push(p))
    const clients = new Map()
    const runs = heats.map(group=>{
      const state = race(group.map(p=>p.name))
      state.time = -8
      return {group,state,inputs:[],connections:new Set()}
    })
    let tick = 0, previous = performance.now(), accumulator = 0
    const timer = setInterval(()=>{
      if (room.status !== 'lobby' || ++tick>30*240) { event.stop();return }
      const now = performance.now()
      accumulator += Math.min(.12,(now-previous)/1000)
      previous = now
      for(const [seat,s] of clients) {
        const m = room.members.get(seat)
        if (!m || m.kicked || !m.connected) { s.disconnect(true); continue }
        if(s.index>=0 && now-s.last>550)s.run.inputs[s.index]=null
      }
      while(accumulator>=1/60) {
        for(const run of runs)if(!run.state.finished)stepRace(run.state,run.inputs,1/60)
        accumulator-=1/60
      }
      if(tick%2===0)for(const run of runs){
        if(run.state.finished && tick%30!==0)continue
        for(const s of run.connections)s.volatile.emit('frame',{race:run.state,seat:s.index})
      }
    },1000/30)
    timer.unref()
    event={id:id(),runs,clients,stop(){
      clearInterval(timer)
      sessions.delete(room)
      for(const s of clients.values())s.disconnect(true)
    }}
    sessions.set(room,event)
  }
  if (!event) return {}
  const heat = host ? 0 : event.runs.findIndex(run=>run.group.some(p=>p.id===member.id))
  if (heat<0) return {id:event.id,waiting:true}
  if (body.action==='open' && body.g!==5) return {error:'End the race first.'}
  return {id:event.id,racing:true,name:'Sunset Relay',heat:heat+1}
}

export function attachRacing(io,manager){
  const ns=io.of('/sunset')
  ns.use((socket,next)=>{
    const {token,id}=socket.handshake.auth||{}
    if(typeof token!=='string')return next(Error('Join a room first'))
    const valid=manager.verifyToken(token)
    if(!valid.ok)return next(Error('Session expired'))
    const room=manager.get(valid.claims.r)
    const member=room?.members.get(valid.claims.p)
    const event=sessions.get(room)
    if(!event||event.id!==id||!member?.connected||member.kicked)return next(Error('No race'))
    const run=member.seat===0?event.runs[0]:event.runs.find(r=>r.group.some(p=>p.id===member.id))
    if(!run)return next(Error('Waiting for next race'))
    socket.data={event,run,member}
    next()
  })
  ns.on('connection',s=>{
    const {event,run,member}=s.data
    event.clients.get(member.id)?.disconnect(true)
    event.clients.set(member.id,s)
    s.run=run
    s.index=run.group.findIndex(p=>p.id===member.id)
    s.last=-Infinity
    run.connections.add(s)
    s.on('drive',input=>{
      const now=performance.now()
      if(s.index<0||!input||typeof input!=='object'||now-s.last<12 && !input.fire && !input.mine && !input.boost)return
      if(now-s.last<12 && s.burst)return
      s.burst=now-s.last<12
      s.last=now
      run.inputs[s.index]={steer:[-1,0,1].includes(input.steer)?input.steer:0,
        brake:input.brake===true,boost:input.boost===true,fire:input.fire===true,mine:input.mine===true}
    })
    s.on('disconnect',()=>{
      run.connections.delete(s)
      if(event.clients.get(member.id)===s){
        event.clients.delete(member.id)
        if(s.index>=0)run.inputs[s.index]=null
      }
    })
  })
  return ()=>{for(const room of manager.all())sessions.get(room)?.stop()}
}
