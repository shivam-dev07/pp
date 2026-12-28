// Tables share a room but never expose a second player's private hand.
const range=n=>Array.from({length:n},(_,i)=>i)
const random=n=>Math.floor(Math.random()*n)
function shuffle(a){
  const b=a.slice()
  for(let i=b.length-1;i>0;i--){
    const j=random(i+1)
    ;[b[i],b[j]]=[b[j],b[i]]
  }
  return b
}
const faces='A23456789TJQK'
const card=c=>faces[c%13]+'♠♥♦♣'[Math.floor(c/13)]
function total(hand){
  let n=hand.reduce((v,c)=>v+Math.min(c%13+1,10),0)
  return n<=11&&hand.some(c=>c%13===0)?n+10:n
}
function poker(hand){
  const ranks=hand.map(c=>c%13||13).sort((a,b)=>b-a)
  const groups=[...new Set(ranks)].map(r=>[ranks.filter(x=>x===r).length,r]).sort((a,b)=>b[0]-a[0]||b[1]-a[1])
  const flush=hand.every(c=>Math.floor(c/13)===Math.floor(hand[0]/13))
  const low=ranks.join()==='13,4,3,2,1'
  const straight=groups.length===5&&(ranks[0]-ranks[4]===4||low)
  const a=groups[0][0],b=groups[1][0]
  const tier=straight&&flush?8:a===4?7:a===3&&b===2?6:flush?5:straight?4:a===3?3:a===2&&b===2?2:a===2?1:0
  return range(5).reduce((v,i)=>14*v+(low?4-i:groups[i]?.[1]||0),tier)
}
export const names=['Quick Bell','Punchline Club','Blackjack','Four in a Row','Crazy Eights','Mind Link','Fuse Deck','Bank or Break','Fleet Hunt','Hue Hunt','Code Pair','Sketch Chain','Face Finder','Five Card Draw','Same Wave','City Loop','Tile Sprint','Block Trade','Odd Brief','Island Works','Rail Link','Case File','Castle Trail','Bluff Stack','Gem Studio','Containment','Block Raid','Harbour Cards','Island Duel']
export const rules=[
'First correct tap wins each question. One try per question.',
'Write a funny ending. Vote for someone else’s line.',
'Hit or stand. Beat the dealer without passing 21.',
'Drop a piece. Connect four across, down or diagonally.',
'Match suit or rank. Play an eight to change suit. Empty your hand.',
'The leader picks secretly. Predict their pick.',
'Draw a card or spend your one pass. Avoid the fuse.',
'Roll to grow your pot. Bank to keep it. A one loses the pot.',
'Three hidden ships per side. Hit all three first.',
'Describe the secret colour in words. Others pick the matching swatch.',
'Give one clue connecting two secret words. Others guess one.',
'Alternate drawing and describing what the last person sent.',
'Ask about one feature per turn or guess the secret face.',
'Replace one card or keep all five. Best poker hand wins.',
'Type a word. Earn one point for every matching teammate.',
'Roll and buy streets. Land on a rival’s street to pay rent.',
'Draw a tile and discard one. Collect three equal or consecutive tiles.',
'Draw a deed or trade with the market. Collect three of one district.',
'One spy gets no topic. Give clues, then vote out the spy.',
'Gather resources and build settlements. Highest score wins.',
'Connect towns in order using matching train tickets.',
'Investigate clues or solve the case. Wrong guesses cost a turn.',
'Extend the shared trail. Score for completed castles.',
'Play a hidden card claiming the required rank. Challenge a bluff or accept.',
'Take gems or buy workshops for points and permanent discounts.',
'Work together. Treat outbreaks before a city reaches six.',
'Draw or steal a random deed. Collect three of one district.',
'Pick a resource card and trade pairs for harbour points.',
'Two rivals race to build forts or charge a toll.'
]
const topics=['A terrible name for a spaceship','A surprise inside a samosa','An awkward wedding toast','A strange office perk','The last thing a pilot should say']
const words=['Moon','River','Crown','Tiger','Glass','Boot','Drum','Star']
const hues=['#fe675a','#ffb12a','#f6e65a','#67ce88','#2dd4bf','#38bdf8','#818cf8','#c084fc','#f472b6']
const facesList=['Red hat','Red glasses','Blue hat','Blue glasses','Green hat','Green glasses']
function table(g,users){
  const n=users.length,deck=shuffle(range(52))
  const ps=users.map((u,i)=>({...u,i,score:0,hand:[],bag:[0,0,0],position:0,shots:[],ships:shuffle(range(16)).slice(0,3)}))
  const t={g,ps,n,deck,turn:0,step:0,rev:0,log:[],grid:Array(42).fill(-1),target:random(6),pair:shuffle(words).slice(0,2),topic:random(5),spy:random(n),market:[0,1,2],cities:[2,2,2],pot:0,rank:0}
  if([2,4,13,23].includes(g))for(const p of ps)p.hand=deck.splice(0,g===2?2:5)
  if(g===2)t.dealer=deck.splice(0,2)
  if(g===4){t.top=deck.pop();t.suit=Math.floor(t.top/13)}
  if(g===15)ps.forEach(p=>p.score=12)
  if(g===16)ps.forEach(p=>p.hand=[random(9)+1,random(9)+1])
  if(g===9)t.target=random(9)
  if(g===21)t.target=random(8)
  if(g===0)t.quiz=shuffle(range(5))
  if(g===6)t.fuse=random(n*2)+1
  return t
}
function line(grid,i){
  const row=Math.floor(i/7),col=i%7
  return [[0,1],[1,0],[1,1],[1,-1]].some(([y,x])=>{
    let count=1
    for(const sign of [-1,1])for(let k=1;k<=3;k++){
      const r=row+y*k*sign,c=col+x*k*sign
      if(r<0||r>=6||c<0||c>=7||grid[r*7+c]!==grid[i])break
      count++
    }
    return count>=4
  })
}
function controls(t,p){
  const {g,ps,n,deck}=t
  const choices=[],add=(label,run)=>choices.push({label,run})
  let prompt=rules[g],board='',input='',art=''
  const say=s=>{t.log=[s,...t.log].slice(0,8)}
  const end=s=>{t.done=s||'Final scores'}
  const win=who=>{who.score++;end(who.name+' wins')}
  const next=(limit=12*n)=>{t.turn=(t.turn+1)%n;if(++t.step>=limit){if(g===4||g===23)for(const q of ps)q.score=-q.hand.length;end()}}
  const active=t.turn===p.i,other=ps[(p.i+1)%n]
  const all=key=>ps.every(q=>q[key]!==undefined)
  const hand=()=>p.hand.map(card).join(' ')
  const bag=()=>p.bag.join(' / ')
  const collect=(labels,cap=8)=>labels.forEach((s,i)=>add(s,()=>{p.bag[i]++;next(n*cap)}))
  const reveal=()=>{if(all('pick'))end('Round complete')}
  if(!t.done || g===3 || g===8)switch(g){
    case 0:{
      const qs=[['7 × 8',56],['12²',144],['Half of 94',47],['11 × 13',143],['9 × 9',81]]
      const [q,a]=qs[t.quiz[t.step]];prompt=q+' = ?'
      if(p.tried!==t.step)range(4).forEach(i=>add(String(a+i-(a%4)),()=>{
        p.tried=t.step
        if(i===a%4||ps.every(x=>x.tried===t.step)){
          if(i===a%4){p.score++;say(p.name+' got '+a)}
          if(++t.step===qs.length)end()
        }
      }))
      break
    }
    case 1:case 14:case 18:{
      const topic=words[t.target]
      prompt=g===1?topics[t.topic]:g===14?'One word for '+topic:g===18&&p.i===t.spy?'You are the spy. Blend in.':'Give a clue for '+topic
      if(p.text===undefined){input='text';add('Submit',s=>{
        p.text=s
        if(all('text')&&g===14){
          for(const q of ps)q.score=ps.filter(x=>x!==q&&x.text.toLowerCase()===q.text.toLowerCase()).length
          end(ps.map(x=>x.text).join(' · '))
        }
        if(all('text'))t.order=shuffle(range(n))
      })}
      else if(all('text')&&p.pick===undefined){
        prompt=g===1?'Vote for the funniest':'Find the spy'
        for(const j of t.order)if(j!==p.i)add((g===18?ps[j].name+' · ':'')+ps[j].text,()=>{
          p.pick=j
          if(g===1)ps[j].score++
          if(all('pick')){
            if(g===18){
              const hits=ps.filter(x=>x.pick===t.spy).length
              for(const x of ps)x.score=x.i===t.spy?Number(hits*2<=n):Number(x.pick===t.spy)
              end('Spy · '+ps[t.spy].name)
            }else end(ps.map(x=>x.name+' · '+x.text).join(' / '))
          }
        })
      }
      break
    }
    case 2:{
      board='Dealer · '+card(t.dealer[0])+'  ?\nYou · '+hand()+' ('+total(p.hand)+')'
      if(!p.pick){
        const settle=()=>{
          p.pick=true
          if(all('pick')){
            while(total(t.dealer)<17)t.dealer.push(deck.pop())
            const d=total(t.dealer)
            for(const q of ps){const v=total(q.hand);q.score=v>21?0:d>21||v>d?2:v===d?1:0}
            end('Dealer '+d+' · '+ps.map(q=>q.name+' '+total(q.hand)).join(' / '))
          }
        }
        if(total(p.hand)<21)add('Hit',()=>{p.hand.push(deck.pop());if(total(p.hand)>=21)settle()})
        add('Stand',settle)
      }
      break
    }
    case 3:
      board=range(6).map(r=>t.grid.slice(r*7,r*7+7).map(v=>v<0?'·':v?'O':'X').join(' ')).join('\n')
      prompt=p.i?'You play O':'You play X'
      if(active)range(7).forEach(c=>{let i=35+c;while(i>=0&&t.grid[i]>=0)i-=7
        if(i>=0)add(String(c+1),()=>{t.grid[i]=p.i;if(line(t.grid,i))win(p);else next(42)})})
      break
    case 4:
      board='Top '+card(t.top)+' · '+'♠♥♦♣'[t.suit]+'\n'+hand()
      if(active){
        p.hand.forEach((c,i)=>{
          const play=s=>{p.hand.splice(i,1);t.top=c;t.suit=s;if(!p.hand.length)win(p);else next(80)}
          if(c%13===7)range(4).forEach(s=>add(card(c)+' → '+'♠♥♦♣'[s],()=>play(s)))
          else if(c%13===t.top%13||Math.floor(c/13)===t.suit)add(card(c),()=>play(Math.floor(c/13)))
        })
        add('Draw & pass',()=>{if(deck.length)p.hand.push(deck.pop());else if(choices.length===1){for(const q of ps)q.score=-q.hand.length;end('Deck empty · fewest cards wins');return}next(80)})
      }
      break
    case 5:case 9:case 10:{
      const labels=g===9?hues:words
      if(!t.clue&&p.i===0){
        if(g===5)labels.forEach((s,i)=>add(s,()=>{t.target=i;t.clue='What did '+p.name+' choose?';p.pick=i}))
        else{prompt='Describe '+(g===9?labels[t.target]:t.pair.join(' + '));input='text';add('Send clue',s=>{t.clue=s;p.pick=-1})}
      }else if(t.clue&&p.pick===undefined){
        prompt=t.clue
        labels.forEach((s,i)=>add(s,()=>{p.pick=i;if(g===10?t.pair.includes(s):t.target===i){p.score++;ps[0].score++}
          if(all('pick'))end(g===10?t.pair.join(' + '):labels[t.target])}))
      }
      break
    }
    case 6:
      if(active){
        add('Draw',()=>{if(--t.fuse===0){p.score=-1;end(p.name+' drew the fuse')}else{p.score++;next()}})
        if(!p.pass)add('Pass',()=>{p.pass=true;next()})
      }break
    case 7:
      board='At risk · '+t.pot
      if(active){
        add('Roll',()=>{const r=random(6)+1;say(p.name+' rolled '+r);if(r===1){t.pot=0;next(n*3)}else t.pot+=r})
        add('Bank',()=>{p.score+=t.pot;t.pot=0;next(n*3)})
      }break
    case 8:
      board='Your fleet · '+p.ships.map(i=>i+1).join(', ')+'\nHits · '+p.shots.filter(i=>other.ships.includes(i)).map(i=>i+1).join(', ')
      if(active)range(16).forEach(i=>{if(!p.shots.includes(i))add(String(i+1),()=>{
        p.shots.push(i);const hit=other.ships.includes(i);say(p.name+' · '+(i+1)+(hit?' hit':' miss'))
        if(hit)p.score++
        if(p.score===3)end(p.name+' wins');else next(32)
      })});break
    case 11:
      if(active){
        if(t.step%2===0){prompt='Draw '+(t.previous||words[t.target]);input='draw'}
        else{prompt='Describe the sketch';art=t.previous;input='text'}
        add('Pass it on',s=>{t.previous=s;if(t.step%2===1)t.captions=[...(t.captions||[]),s];next(n);if(t.done)t.log=t.captions||[];if(t.done)end('Started with '+words[t.target]+(t.step%2===1?' · Final sketch below':''))})
      }break
    case 12:case 21:{
      const set=g===12?facesList:words
      if(active){
        const secret=set[t.target]
        const features=g===12?['Red','Blue','Green','hat']:['Contains o','Contains r','Contains a','Four letters']
        features.forEach((s,i)=>add(s+'?',()=>{
          const yes=g===12?secret.includes(s):i===3?secret.length===4:secret.toLowerCase().includes(s.slice(-1))
          say(s+'? '+(yes?'Yes':'No'));next()
        }))
        set.forEach((s,i)=>add('Guess '+s,()=>{if(i===t.target)win(p);else{say(s+' is out');next()}}))
      }break
    }
    case 13:
      board=hand()
      if(!p.pick){
        const show=()=>{p.pick=true;if(all('pick')){
          const ranks=ps.map(x=>poker(x.hand))
          ps.forEach(q=>q.score=Number(ranks[q.i]===Math.max(...ranks)))
          end(ps.map(x=>x.name+' '+x.hand.map(card).join(' ')).join(' / '))
        }}
        p.hand.forEach((c,i)=>add('Replace '+card(c),()=>{p.hand[i]=deck.pop();show()}))
        add('Keep',show)
      }break
    case 15:
      board='Streets · '+t.grid.slice(0,8).map(v=>v<0?'—':ps[v].name).join(' / ')+'\nLocation '+p.position
      if(active){
        if(t.buy)add('Buy for 3',()=>{p.score-=3;t.grid[p.position]=p.i;t.buy=false;next()})
        if(t.buy)add('Skip',()=>{t.buy=false;next()})
        else add('Roll',()=>{
          p.position+=1+random(6);if(p.position>=8)p.score+=4;p.position%=8
          const owner=t.grid[p.position]
          if(owner<0&&p.score>=3)t.buy=true
          else{if(owner>=0&&owner!==p.i){ps[owner].score+=2;p.score-=2}next()}
        })
      }break
    case 16:
      board='Tiles · '+p.hand.join(' ')
      if(active){
        if(p.hand.length===2)add('Draw',()=>p.hand.push(random(9)+1))
        else{
          const [a,b,c]=p.hand.slice().sort((x,y)=>x-y)
          if(a===c||(a+1===b&&b+1===c))add('Claim set',()=>win(p))
          else p.hand.forEach((v,i)=>add('Discard '+v,()=>{p.hand.splice(i,1);next()}))
        }
      }break
    case 17:case 26:{
      const districts=['Park','Hill','Bay']
      board='Park / Hill / Bay · '+bag()
      if(active){
        const check=()=>{if(p.bag.includes(3))win(p);else next()}
        add('Draw deed',()=>{p.bag[random(3)]++;check()})
        if(g===17)t.market.forEach((v,i)=>p.bag.forEach((amount,j)=>{
          if(amount&&j!==v)add(districts[j]+' → '+districts[v],()=>{p.bag[j]--;p.bag[v]++;t.market[i]=j;check()})
        }))
        else if(other.bag.some(Boolean))add('Raid '+other.name,()=>{const j=shuffle(range(3).filter(i=>other.bag[i]))[0];other.bag[j]--;p.bag[j]++;check()})
      }break
    }
    case 19:case 20:case 24:case 27:case 28:{
      const labels=g===20?['Red','Blue','Gold']:g===24?['Ruby','Jade','Opal']:['Wood','Stone','Fish']
      board=labels.join(' / ')+' · '+bag()
      if(active){
        collect(labels)
        const spend=(cost,value,title)=>{
          if(cost.every((v,i)=>v<=p.bag[i]))add(title+' +'+value,()=>{cost.forEach((v,i)=>p.bag[i]-=v);p.score+=value;next(n*8)})
        }
        if(g===20){
          const i=p.score%3;board+='\nNext station · '+labels[i];spend(range(3).map(j=>Number(i===j)),1,'Connect')
        }else if(g===24){
          spend([1,1,Number(!p.score)],3,'Workshop');spend([0,0,2],1,'Mine')
        }else if(g===27)labels.forEach((s,i)=>spend(range(3).map(j=>i===j?2:0),i+1,'Ship '+s))
        else{
          spend([1,1,0],2,'Build');spend([0,1,2],4,'Port')
          if(g===28&&p.bag[2]&&other.score>0)add('Toll',()=>{p.bag[2]--;other.score--;p.score++;next(n*8)})
        }
      }break
    }
    case 22:
      board='Trail · '+(t.trail||'Gate')
      if(active)for(const type of ['Road','Tower','Wall'])add(type,()=>{
        t.trail=((t.trail||'')+' '+type).trim();p.score++
        if(t.trail.endsWith('Road Wall Tower')){p.score+=4;t.trail='';say(p.name+' finished a castle')}
        next(6*n)
      })
      prompt='Finish Road → Wall → Tower for four bonus points.';break
    case 23:{
      board=hand()+' · Claim '+faces[t.rank]
      if(active){
        if(t.claim){
          const {i,c}=t.claim
          add('Challenge',()=>{const loser=c%13===t.rank?p:ps[i];loser.hand.push(c);say(card(c)+' · '+loser.name+' takes it');t.claim=null;t.rank=(t.rank+1)%13;if(!ps[i].hand.length)win(ps[i])})
          add('Accept',()=>{t.claim=null;t.rank=(t.rank+1)%13;if(!ps[i].hand.length)win(ps[i])})
        }else p.hand.forEach((c,i)=>add('Play '+card(c),()=>{p.hand.splice(i,1);t.claim={i:p.i,c};next(80)}))
      }break
    }
    case 25:
      board='North / East / West · '+t.cities.join(' / ')
      if(active)t.cities.forEach((v,i)=>{if(v)add('Treat '+['North','East','West'][i],()=>{
        t.cities[i]=Math.max(0,v-2);p.score++;next(8*n)
        if(!t.cities.some(Boolean))end('All cities safe')
        else if(++t.cities[random(3)]>=6)end('Outbreak · team lost')
      })});break
  }
  if(t.done&&g===11&&t.step%2===1)art=t.previous
  return {prompt,board,input,art,choices}
}
export function createNight(g,users,id){
  const size=[3,8,28].includes(g)?2:g===13?8:g===2?5:6
  const tables=[]
  const groups=Math.ceil(users.length/size)
  for(let i=0;i<groups;i++){
    const batch=users.filter((_,j)=>j%groups===i)
    if(batch.length===1&&size===2)batch.push({...batch[0],id:'cpu',name:'Robot'})
    tables.push(table(g,batch))
  }
  return {id,g,tables}
}
export function move(t,p,index,value,rev){
  if(t.done||rev!==version(t,p)||!Number.isInteger(index))return false
  const {choices,input}=controls(t,p)
  if(!choices[index])return false
  if(input==='text'&&(typeof value!=='string'||!value.trim()||value.length>90))return false
  if(input==='draw'&&(typeof value!=='string'||!/^([01]{400})$/.test(value)))return false
  choices[index].run(input?value.trim():undefined)
  p.actions=(p.actions||0)+1
  t.rev++
  while(!t.done&&t.ps[t.turn].id==='cpu'){
    const bot=controls(t,t.ps[t.turn]).choices
    if(!bot.length)break
    bot[random(bot.length)].run()
  }
  return true
}
export function view(t,p){
  const {choices,...rest}=controls(t,p)
  return {...rest,choices:t.done?[]:choices.map(c=>c.label),rev:version(t,p),done:t.done,log:t.log,
    scores:t.ps.map(x=>[x.name,x.score]),turn:[0,1,2,5,9,10,13,14,18].includes(t.g)?'':t.ps[t.turn].name}
}
function version(t,p){
  return t.g===0?t.step:[1,2,5,9,10,13,14,18].includes(t.g)?(p.actions||0):t.rev
}

const nights=new WeakMap()
export function hasTables(room){return nights.has(room)}
export function dispatch(room,member,body,id){
  const host=member.seat===0
  let night=nights.get(room)
  if(host&&body.action==='close'&&night&&night.id===body.id){nights.delete(room);night=null}
  if(host&&body.action==='open'&&!night){
    const g=body.g
    if(!Number.isInteger(g)||!names[g])return {error:'Unknown game'}
    const users=[...room.members.values()].filter(x=>x.seat!==0&&x.connected&&!x.kicked).map(x=>({id:x.id,name:x.name}))
    const min=[1,18].includes(g)?3:[2,7,13,25].includes(g)?1:2
    if(users.length<min)return {error:'Invite at least '+min+' guests'}
    night=createNight(g,shuffle(users),id())
    nights.set(room,night)
  }
  if(!night)return host?{names,rules}:{}
  const common={id:night.id,name:names[night.g],rule:rules[night.g]}
  if(host){
    const results=night.tables.map(t=>({done:t.done||'',scores:t.ps.map(p=>[p.name,p.score]),turn:t.ps[t.turn].name}))
    return {...common,results}
  }
  const i=night.tables.findIndex(t=>t.ps.some(p=>p.id===member.id))
  if(i<0)return {...common,waiting:true}
  const t=night.tables[i],p=t.ps.find(x=>x.id===member.id)
  if(body.action==='play'&&(night.id!==body.id||!move(t,p,body.index,body.value,body.rev)))
    return {...common,...view(t,p),table:i+1,error:'Turn changed. Check the board.'}
  return {...common,...view(t,p),table:i+1}
}
