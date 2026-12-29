import { arcade, choose, makeArcade, project, tickArcade } from '../apps/server/src/arcade.mjs'
import { dispatch } from '../apps/server/src/party-tables.js'
function check(condition, label) { if (!condition) throw Error(label) }
for (const count of [2, 7, 499]) {
 const guests = Array.from({length:count},(_,i)=>({name:'Player '+i,id:String(i),seat:i+1,connected:true}))
 const host = {id:'host',seat:0}
 const room = {members:new Map(guests.map(p=>[p.id,p]))}
 const request = (member,body={})=>dispatch(room,member,body,()=> 'abc')
 for (let g=0;g<arcade.length;g++){
  const open={action:'open',g:g+5}
  check(!request(guests[0],open).id,'guest start')
  const initial=request(host,open)
  check(initial.game===g&&!initial.self&&initial.q.n===count,'host board')
  check(request(guests[0],{action:'close',id:'abc'}).id==='abc','guest closed room')
  const indices=Array.from({length:initial.q.count},(_,i)=>i%initial.q.labels.length)
  const input={action:'play',id:'abc',rev:1,value:indices}
  check(request(guests[0],{...input,id:'wrong'}).ready===0,'stale room')
  check(request(guests[0],input).ready===(g===2?0:1),'submit')
  check(!request(guests[1]).self.move,'privacy')
  check(!request(host,{action:'close',id:'abc'}).id,'close')
  const r=makeArcade(g,guests,'xyz',0)
  for(let round=1;round<=6;round++){
   const p=r.players[0]
   check(!choose(r,p,round,[-1],r.unlock),'invalid')
   check(!choose(r,p,round-1,indices,r.unlock),'stale')
   check(!choose(r,p,round,indices,r.end),'late')
   check(!project(r,p,r.unlock).lights,'memory answer leaked')
   for(const person of r.players){
    const m=Array.from({length:r.q.count},(_,i)=>i%r.q.labels.length)
    check(choose(r,person,round,m,r.unlock),'valid move')
    check(!choose(r,person,round,m,r.unlock),'duplicate')
   }
   check(r.players.every(x=>Number.isFinite(x.score)&&x.score>=0),'score')
   check(r.stage===(round===6?'final':'reveal'),'round end')
   tickArcade(r,r.end)
  }
  const timeout=makeArcade(g,guests,'timeout',0)
  tickArcade(timeout,timeout.end)
  check(timeout.stage==='reveal'&&timeout.players.every(x=>!x.score),'timeout')
 }
}
console.log('Arcade tests passed')
const pair = [{id:'a',name:'Ada'}, {id:'b',name:'Ben'}]
for (const [g, first, second, expected] of [
 [1,[0,1],[1,3],[100,0]],
 [4,[5],[2],[null,0]],
 [8,[0],[1],[100,0]],
 [8,[1],[1],[35,35]],
]) {
 const room=makeArcade(g,pair,'test',0)
 choose(room,room.players[0],1,first,1)
 choose(room,room.players[1],1,second,2)
 room.players.forEach((p,i)=>check(p.score===(expected[i]??room.q.prize),'scoring '+g))
}
const wallet=makeArcade(4,pair,'test',0)
wallet.players[0].cash=1
check(!choose(wallet,wallet.players[0],1,[2],10),'credit limit')
const switches=makeArcade(10,pair,'test',0)
check(!choose(switches,switches.players[0],1,[1,1,1],10),'duplicate switches')
