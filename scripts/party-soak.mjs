import {Server} from 'socket.io'
import {io} from 'socket.io-client'
import {attachConsole,consoleRequest} from '../apps/server/src/party/network.mjs'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
const server=new Server(0,{serveClient:false})
const port=server.httpServer.address().port
const people=Array.from({length:25},(_,seat)=>({seat,id:String(seat),name:'Guest '+seat,connected:true}))
const room={status:'lobby',code:'TEST',hostId:'0',members:new Map(people.map(p=>[p.id,p]))}
const stats=[],memory=[]
const manager={all:()=>[room],get:()=>room,verifyToken:p=>({ok:true,claims:{p}})}
const stop=attachConsole(server,manager,()=>{},x=>stats.push(x))
const {id}=consoleRequest(room,people[0],{action:'open',g:5},()=> 'af000000')
const clients=people.map(p=>io('http://127.0.0.1:'+port+'/mela',{transports:['websocket'],auth:{id,token:p.id},forceNew:true}))
let state,hostSeq=0,frames=0
const seq=people.map(()=>0)
function send(i,op,rest={}){
 if(state&&clients[i].connected)clients[i].emit('act',{matchId:id,roundId:state.roundId,seq:i?++seq[i]:++hostSeq,op,...rest})
}
clients[0].on('state',s=>{state=s;frames++})
await Promise.all(clients.map(c=>once(c,'connect')))
await sleep(500)
assert.equal(state.players.length,24)
send(0,'start',{game:1})
let turns=0
const botTimer=setInterval(()=>{
 turns++
 for(let i=1;i<25;i++){
  const a=i+turns/18
  send(i,turns%50?'move':'dash',{x:Math.cos(a),y:Math.sin(a)})
 }
 if(state.phase==='awards')send(0,'start',{game:1-state.game})
 if(state.phase==='plan'&&turns%100===0)for(let i=1;i<25;i++)send(i,'lock')
},35)
for(let m=0;m<30;m++){
 const before=frames
 const cycle=Array.from({length:m%5===4?8:7},(_,j)=>clients[1+(m*7+j)%24])
 cycle.forEach(c=>c.disconnect())
 await sleep(1200);cycle.forEach(c=>c.connect())
 await sleep(58800)
 assert(frames>before+700&&state.players.filter(p=>p.online).length===24)
 memory.push(Math.round(process.memoryUsage().heapUsed/1048576))
 console.log('minute',m+1,state.phase,frames,'heap MB',memory.at(-1))
}
clearInterval(botTimer)
const p95=stats.sort((a,b)=>a-b)[Math.floor(stats.length*.95)]
console.log('tick p95',p95,'heap samples',memory.join(','))
assert(p95<8)
assert(Math.min(...memory.slice(-5))<Math.min(...memory.slice(4,9))+32)
clients.forEach(c=>c.disconnect());stop();server.close()
console.log('PASS 24 real socket clients · 30 min · 216 reconnects')
