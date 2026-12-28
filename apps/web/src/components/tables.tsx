import { useEffect, useRef, useState } from 'react';
import { loadSession } from '../net/session.js';
import { resolveApiBase } from '../net/socket-service.js';

type Scores = [string,number][];
type Frame = {
  data?: { g: number };
  names?:string[];rules?:string[];error?:string;id?:string;name?:string;rule?:string;
  results?:{done:string;scores:Scores;turn:string}[];
  scores?:Scores;turn?:string;done?:string;table?:number;prompt?:string;board?:string;
  choices?:string[];rev?:number;input?:string;art?:string;log?:string[];waiting?:boolean;
};
const blank='0'.repeat(400);
const button='min-h-tap rounded-xl bg-brand px-3 py-3 font-bold text-brand-contrast disabled:opacity-50';
function Sketch({bits,paint}:{bits:string;paint?:(i:number)=>void}){
  return <svg viewBox="0 0 20 20" aria-label="Sketch" className="mx-auto w-full max-w-xs rounded-xl bg-white"
    style={{touchAction:paint?'none':'auto'}} onPointerDown={e=>{if(paint)e.currentTarget.setPointerCapture(e.pointerId);}}
    onPointerMove={e=>{
      if(!paint||!e.buttons)return;
      const b=e.currentTarget.getBoundingClientRect();
      const x=Math.floor((e.clientX-b.left)*20/b.width), y=Math.floor((e.clientY-b.top)*20/b.height);
      if(x>=0&&x<20&&y>=0&&y<20)paint(y*20+x);
    }}>
    {Array.from(bits,(bit,i)=><rect key={i} x={i%20} y={Math.floor(i/20)} width="1" height="1" fill={bit==='1'?'black':'white'} onPointerDown={()=>paint?.(i)}/>)}
  </svg>;
}
export function Tables({host=false}:{host?:boolean}){
  const [f,set]=useState<Frame>({});
  const [value,write]=useState('');
  const [bits,draw]=useState(blank);
  const [busy,lock]=useState(false);
  const [error,warn]=useState('');
  const screen = useRef<HTMLIFrameElement>(null);
  const seq=useRef(0);
  const sending=useRef(false);
  async function send(body:Record<string,unknown>={}){
    const s=loadSession();
    if(!s||sending.current)return;
    const ticket=++seq.current;
    if(body['action']){sending.current=true;lock(true);}
    try{
      const r=await fetch(resolveApiBase()+'/api/rooms/'+s.roomCode+'/tables',{
        method:'POST',headers:{'content-type':'application/json','x-session-token':s.sessionToken},
        body:JSON.stringify(body),signal:AbortSignal.timeout(6000)
      });
      if(!r.ok)throw Error();
      const frame=await r.json() as Frame;
      if(ticket!==seq.current)return;
      if(frame.id||!frame.error)set(frame);
      if(body['action']||frame.error)warn(frame.error??'');else warn(old=>old.startsWith('Table unavailable')?'':old);
      if(body['action']&&!frame.error){write('');draw(blank);}
    }catch{if(ticket===seq.current)warn('Table unavailable. Retrying…');}
    finally{if(body['action']){sending.current=false;lock(false);}}
  }
  useEffect(()=>{
    let live=true;
    let timer:number;
    async function poll(){
      await send();
      if(live)timer=window.setTimeout(()=>void poll(),1200+Math.random()*400);
    }
    void poll();
    return ()=>{live=false;window.clearTimeout(timer);seq.current++;};
  },[]);
  useEffect(()=>{write('');draw(blank);},[f.id]);
  useEffect(() => {
    if (!f.data || host) return;
    const child = screen.current?.contentWindow;
    const sync = () => child?.postMessage({kind:'night-frame',frame:f},location.origin);
    function receive(e: MessageEvent) {
      if (!child || e.source !== child || e.origin !== location.origin) return;
      if (e.data?.kind === 'night-ready') sync();
      if (e.data?.kind === 'night-play' && e.data.id === f.id && !sending.current) {
        const {index, value, rev} = e.data;
        void send({action:'play',id:f.id,index,value,rev});
      }
    }
    window.addEventListener('message',receive);
    sync();
    return () => window.removeEventListener('message',receive);
  },[f,host]);
  if(!host&&f.data)return <div>
    {error&&<p role="alert">{error}</p>}
    <iframe ref={screen} title={f.name ?? 'Game table'} src="/nightshift.html#live"
      style={{width:'100%',height:'82dvh',border:0,borderRadius:18}} />
  </div>;
  if(!host&&!f.id&&!error)return null;
  return <section className="flex w-full flex-col gap-3 rounded-2xl border border-border bg-surface-raised p-4 text-left text-text">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-xl font-extrabold">{f.name??'Table games'}</h2>
      {f.table&&<strong>Table {f.table}</strong>}
      {host&&f.id&&<button className={button} disabled={busy} onClick={()=>void send({action:'close',id:f.id})}>End tables</button>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {f.names&&<details><summary className="cursor-pointer font-bold">Choose from {f.names.length} games</summary>
      <p className="my-3 text-sm">Invite everyone first. Starting a game assigns guests to tables.</p>
      <div className="grid max-h-[48vh] gap-2 overflow-y-auto">
        {f.names.map((name,g)=><button key={name} disabled={busy} className="rounded-xl border border-border p-3 text-left hover:bg-surface-sunken" onClick={()=>void send({action:'open',g})}>
          <strong>{g<5?'★ ':''}{name}</strong><span className="block text-sm">{f.rules?.[g]}</span>
        </button>)}
      </div></details>}
    <p>{f.rule}</p>
    {f.results&&<><strong>{f.results.filter(r=>r.done).length} / {f.results.length} tables finished</strong>
      <ol className="max-h-[48vh] overflow-y-auto">{f.results.map((r,i)=><li key={i} className="border-b border-border py-3">
        <b>Table {i+1} · {r.done?'Finished':'Playing'}</b>
        <p>{r.scores.map(([name,score])=>name+' '+score).join(' · ')}</p>
      </li>)}</ol></>}
    {f.waiting&&<p>Tables are seated. Join the next round.</p>}
    {f.scores&&<p>{f.scores.map(([name,score])=>name+' '+score).join(' · ')}</p>}
    {f.done?<><strong>{f.done}</strong>{f.board&&<pre className="whitespace-pre-wrap text-center">{f.board}</pre>}{f.art&&<Sketch bits={f.art}/>}</>:f.table&&<>
      {f.turn&&<b>Turn · {f.turn}</b>}
      {f.prompt!==f.rule&&<strong>{f.prompt}</strong>}
      {f.prompt?.match(/^Describe #[a-f0-9]{6}$/)&&<div className="h-16 rounded-xl" style={{backgroundColor:f.prompt.slice(-7)}}/>}
      {f.board&&<pre className="whitespace-pre-wrap rounded-xl bg-surface-sunken p-3 text-center text-lg">{f.board}</pre>}
      {f.art&&<Sketch bits={f.art}/>}
      {f.input==='draw'&&<><Sketch bits={bits} paint={i=>draw(old=>old.slice(0,i)+'1'+old.slice(i+1))}/><button onClick={()=>draw(blank)}>Clear drawing</button></>}
      {f.input==='text'&&<input aria-label="Your answer" maxLength={90} className="rounded-lg border border-border bg-surface p-3" value={value} onChange={e=>write(e.target.value)}/>}
      <div className="grid grid-cols-2 gap-2">{f.choices?.map((label,index)=>
        <button key={index} className={button+' break-words'} disabled={busy||(f.input==='text'&&!value.trim())}
          onClick={()=>void send({action:'play',id:f.id,rev:f.rev,index,value:f.input==='draw'?bits:value})}>
          {/^#[a-f0-9]{6}$/.test(label)&&<span className="block h-10 rounded-lg" style={{backgroundColor:label}}/>}{label}
        </button>)}</div>
      {f.choices?.length===0&&<p>Waiting for the other players…</p>}
    </>}
    {f.log?.map((line,i)=><p key={i}>{line}</p>)}
  </section>;
}
