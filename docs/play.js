'use strict';
(() => {
  const get = id => document.getElementById(id);
  const form=get('unlock'), field=get('code'), reveal=get('reveal'), go=get('go');
  const status=get('status'), cover=get('door'), canvas=get('game');
  const build=document.documentElement.dataset.build;
  let packed, running=false, busy=false, failed=false;
  function fit(){
    const {width,height}=canvas.getBoundingClientRect();
    if(!height || !width) return;
    const density=Math.min(window.devicePixelRatio || 1, 960/width, 2020/height);
    const w=Math.round(width*density), h=Math.round(height*density);
    if(canvas.width!==w) canvas.width=w;
    if(canvas.height!==h) canvas.height=h;
  }
  new ResizeObserver(fit).observe(canvas);
  fit();
  canvas.addEventListener('contextmenu',e=>e.preventDefault());
  canvas.addEventListener('touchmove',e=>e.preventDefault(),{passive:false});
  function say(message,error=false){
    status.textContent=message;
    status.classList.toggle('error',error);
  }
  function locked(value){
    busy=value;
    go.disabled=field.disabled=reveal.disabled=value;
    get('action').textContent=value?'加载中…':'进入游戏';
    form.setAttribute('aria-busy',String(value));
  }
  function fatal(msg){
    failed=true;
    cover.hidden=false;
    get('action').textContent='重新加载';
    say(msg,true);
    go.disabled=false;
    field.disabled=reveal.disabled=true;
  }
  reveal.addEventListener('click',()=>{
    const on=field.type==='password';
    field.type=on?'text':'password';
    reveal.setAttribute('aria-pressed',String(on));
    reveal.setAttribute('aria-label',on?'隐藏口令':'显示口令');
  });
  async function download(){
    if(packed)return packed;
    const response=await fetch('./game.bin?v='+build,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(100000)});
    if(!response.ok)throw Error('download');
    const total=Number(response.headers.get('Content-Length'))||0;
    const reader=response.body.getReader(), chunks=[];
    let size=0;
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      chunks.push(value);size+=value.length;
      if(size>32*1024*1024)throw Error('size');
      say(total?'正在加载试玩包  '+Math.min(99,Math.floor(100*size/total))+'%':'正在加载试玩包  '+(size/1048576).toFixed(1)+' MB');
    }
    const data=new Uint8Array(await new Blob(chunks).arrayBuffer());
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
    const fingerprint=Array.from(digest.slice(0,8),n=>n.toString(16).padStart(2,'0')).join('');
    if(fingerprint!==build || new TextDecoder().decode(data.subarray(0,4))!=='BB01')throw Error('integrity');
    packed=data;
    return packed;
  }
  async function decrypt(data,secret){
    const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),'PBKDF2',false,['deriveKey']);
    const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:data.subarray(4,20),iterations:600000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['decrypt']);
    return crypto.subtle.decrypt({name:'AES-GCM',iv:data.subarray(20,32),additionalData:data.subarray(0,32)},key,data.subarray(32));
  }
  async function play(clear){
    const length=new DataView(clear).getUint32(0,true);
    const manifest=JSON.parse(new TextDecoder().decode(new Uint8Array(clear,4,length)));
    const blob=new Blob([clear]);
    const read=name=>{
      const [offset,size,original]=manifest[name];
      const start=4+length+offset;
      const stream=blob.slice(start,start+size).stream().pipeThrough(new DecompressionStream('gzip'));
      return new Response(stream,{headers:{'Content-Length':String(original),'Content-Type':name.endsWith('.wasm')?'application/wasm':'application/octet-stream'}});
    };
    const moduleURL=async name=>{
      const bytes=await read(name).arrayBuffer();
      return URL.createObjectURL(new Blob([bytes],{type:'text/javascript'}));
    };
    window.__bbRead=async name=>read(name);
    window.__bbAudio=await Promise.all([moduleURL('index.audio.worklet.js'),moduleURL('index.audio.position.worklet.js')]);
    const script=document.createElement('script');
    script.src=await moduleURL('index.js');
    await new Promise((ok,no)=>{script.onload=ok;script.onerror=no;document.head.appendChild(script)});
    URL.revokeObjectURL(script.src);
    const missing=Engine.getMissingFeatures({threads:false});
    if(missing.length)throw Error('features');
    fit();
    let done=false;
    const ready=()=>{
      if(done||failed)return;
      done=true;
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        cover.hidden=true;
        canvas.focus({preventScroll:true});
        running=true;
      }));
    };
    window.addEventListener('beatbound-ready',ready,{once:true});
    const engine=new Engine({canvas,executable:'index',canvasResizePolicy:0,persistentPaths:[],focusCanvas:false,
      fileSizes:{'index.pck':manifest['index.pck'][2],'index.wasm':manifest['index.wasm'][2]},
      onPrint:(...line)=>{console.log(...line);if(line.join(' ').includes('Beatbound | ready'))ready()},
      onExit:()=>fatal('游戏已结束，可以重新进入。')});
    await engine.startGame();
    delete window.__bbRead;
    setTimeout(()=>{if(!done && !failed)fatal('游戏没有正常启动，请重新加载。')},14000);
  }
  field.addEventListener('input',()=>{field.removeAttribute('aria-invalid');if(status.classList.contains('error'))say('打开声音，跟着节拍点一下')});
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(failed){location.reload();return}
    if(busy||running)return;
    let secret=field.value.toUpperCase().replace(/[\s-]/g,'');
    if(!/^[A-HJ-NP-Z2-9]{20}$/.test(secret)){
      say('请输入完整的 5 组试玩口令。',true);
      field.setAttribute('aria-invalid','true');field.focus();return;
    }
    if(!window.isSecureContext||!crypto.subtle||!window.DecompressionStream||!window.WebAssembly||!window.AudioWorkletNode){
      say('请用新版 Safari 或 Chrome，通过 HTTPS 打开。',true);return;
    }
    field.blur();locked(true);
    let phase='download';
    try{
      say('正在加载试玩包…');
      const data=await download();
      phase='unlock';say('正在核对口令…');
      const clear=await decrypt(data,secret);
      phase='start';secret='';field.value='';packed=null;
      say('正在准备音乐与画面…');
      await play(clear);
    }catch(err){
      if(phase==='unlock' && err.name==='OperationError'){
        locked(false);field.value='';field.setAttribute('aria-invalid','true');
        say('口令不对，请检查后再试。',true);field.focus();
      }else if(phase==='download'){
        locked(false);packed=null;
        say(err.message==='integrity'?'版本已更新，请刷新后再试。':'试玩包加载失败，请检查网络后再试。',true);
      }else{
        console.error('Web launch error',err?.name);
        fatal('启动失败，请确认浏览器支持 WebGL 2。');
      }
    }finally{secret=''}
  });
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
  window.addEventListener('pagehide',()=>{field.value=''});
})();
