const PI=Math.PI,TAU=PI*2,L=2400,FINISH=L*2,N=6
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
const wrap=z=>((z%L)+L)%L
const gap=(a,b)=>wrap(a-b+L/2)-L/2
const colors=['#ff5035','#3de2ec','#ffe251','#9581ff','#ff78b8','#9bef62']
const drivers=['Rex','Nova','Ace','Kit','Lux','Sol']
function bend(z){
 const u=TAU*z/L
 return .006*Math.sin(4*u)+.0038*Math.sin(7*u+.5)+.0022*Math.cos(2*u)
}
function height(z){const u=TAU*z/L;return 6*Math.sin(3*u)+2.2*Math.sin(8*u)}
function race(names){
 return {time:-3,events:[],shots:[],mines:[],order:[],serial:0,expiry:0,cars:drivers.map((name,i)=>({
 i,name:names[i]||name,human:i<names.length,x:(i%2?2:-2),z:-(2-(i>>1))*7,v:0,dx:0,energy:100,
 boost:0,cool:0,stun:0,done:0,slip:0,guard:0,hit:0,pad:-1
 }))}
}
function burst(r,c,kind){
 r.events.push({id:++r.serial,x:c.x,z:c.z,kind,t:r.time})
 if(r.events.length>32)r.events.shift()
}
function impact(r,c){
 if(c.guard>0||c.done)return
 burst(r,c,'boom');c.v*=.53;c.stun=.45;c.guard=2;c.boost=0;c.hit=.6
}
function ai(r,c){
 const lane=3.7*Math.sin(c.z*.009+c.i*1.7)
 let desired=lane
 for(const other of r.cars){
  const ahead=gap(other.z,c.z)
  if(ahead>0&&ahead<18&&Math.abs(c.x-other.x)<2.4&&c.v>=other.v-2)desired=other.x>0?-3.4:3.4
 }
 const steer=clamp((desired-c.x)*.29-c.dx*.077+bend(c.z)*c.v*c.v*.42/35,-1,1)
 const speed=51+4*Math.sin(c.i*5.4+c.z/200)+clamp((Math.max(...r.cars.map(a=>a.z))-c.z)*.02,-4,4)
 return {steer,brake:c.v>speed+1,boost:c.energy>80&&Math.sin(c.z*.032+c.i)>0.75,fire:Math.sin(r.time*1.32+c.i*4)>.88,mine:Math.cos(r.time*1.6+c.i*3)>.97}
}
function stepRace(r,inputs,dt){
 r.time+=dt
 if(r.time<0||r.finished)return
 for(const c of r.cars){
  if(c.done)continue
  const u=inputs[c.i]||ai(r,c)
  for(const k of ['stun','guard','cool','boost','hit'])c[k]=Math.max(0,c[k]-dt)
  if(u.boost&&c.energy>=40&&!c.boost&&!c.stun){c.boost=1.45;c.energy-=40;burst(r,c,'nitro')}
  if((u.fire||u.mine)&&!c.cool&&!c.stun){
   c.cool=3.2
   if(u.mine)r.mines.push({i:c.i,x:c.x,z:c.z-3,life:10})
   else r.shots.push({i:c.i,x:c.x,z:c.z+2,life:2})
  }
  const off=Math.abs(c.x)>6.9
  const cap=off?27:c.boost?81:59
  c.energy=Math.min(100,c.energy+dt*(c.slip>.65?9:4))
  c.v=clamp(c.v+(u.brake?-33:c.stun?-9:c.v>cap?-24:c.boost?32:19-c.v*.24)*dt,0,84)
  const steering=clamp(Number(u.steer)||0,-1,1)
  c.dx+=(steering*(c.stun?8:35)-c.dx*(u.brake?2.6:4.1)-bend(c.z)*c.v*c.v*.42)*dt
  c.x+=c.dx*dt
  c.slip=Math.abs(c.dx)/9
  if(Math.abs(c.x)>8.35){c.x=Math.sign(c.x)*8.34;c.dx*=-.35;c.v*=.86;burst(r,c,'spark')}
  c.z+=c.v*dt
  const pad=Math.floor((c.z-100)/200)
  if(pad>=0&&pad!==c.pad&&c.z-100-pad*200<7&&Math.abs(c.x-(pad%2?3.5:-3.5))<1.85){
   c.pad=pad;c.boost=1.1;c.energy=Math.min(100,c.energy+16);burst(r,c,'nitro')
  }
  if(c.z>=FINISH){c.done=r.time;r.order.push(c.i);c.v=0;if(!r.expiry)r.expiry=r.time+22}
 }
 for(const a of r.cars)for(const b of r.cars){
  if(b.i<=a.i||a.done||b.done)continue
  const dz=gap(a.z,b.z),dx=a.x-b.x
  if(Math.abs(dz)<3.8&&Math.abs(dx)<1.98){
   const sign=dx>=0?1:-1
   a.x+=sign*.1;b.x-=sign*.1;a.dx=sign*3;b.dx=-sign*3
   const rear=dz>0?b:a
   rear.v*=.95
   if(Math.abs(dz)>2.9)burst(r,rear,'spark')
  }
 }
 for(const shot of r.shots){
  const target=r.cars.filter(c=>c.i!==shot.i&&!c.done&&gap(c.z,shot.z)>0&&gap(c.z,shot.z)<75).sort((a,b)=>gap(a.z,shot.z)-gap(b.z,shot.z))[0]
  if(target)shot.x+=clamp(target.x-shot.x,-9*dt,9*dt)
  shot.z+=dt*106
 }
 for(const item of [...r.shots,...r.mines]){
  item.life-=dt
  for(const c of r.cars)if(c.i!==item.i&&!c.done&&Math.abs(gap(c.z,item.z))<2.8&&Math.abs(c.x-item.x)<1.6){
   impact(r,c);item.life=0;break
  }
 }
 r.shots=r.shots.filter(o=>o.life>0)
 r.mines=r.mines.filter(o=>o.life>0)
 r.events=r.events.filter(o=>r.time-o.t<1.1)
 if(r.order.length===N||(r.expiry&&r.time>r.expiry)||r.time>165)r.finished=true
}
function ranking(r){
 return r.cars.slice().sort((a,b)=>a.done&&b.done?a.done-b.done:a.done?-1:b.done?1:b.z-a.z)
}
export {race, stepRace}
