// Step-by-step test of automatic mode with a stand-in for the models (so it runs anywhere, fast).
// Run: npm i playwright-core && node tests/auto.test.js [path-to-index.html]
const {chromium,devices}=require('playwright-core');const path=require('path');
const PAGE='file://'+path.resolve(process.argv[2]||path.join(__dirname,'../index.html'));
const MOCK=`let ready=false;onmessage=({data})=>{if(data.type=='go-ready'){postMessage({type:'progress',loaded:40e6,total:76e6});setTimeout(()=>{ready=true;postMessage({type:'ready'})},50)}
 if(data.type=='go-fail')postMessage({type:'failed',error:'x'});
 if(data.type=='say'){postMessage({type:'speech',id:1});postMessage({type:'final',id:1,text:data.text,emb:new Float32Array(data.emb),secs:data.secs||3});postMessage({type:'done',id:1})}};`;
const INIT=`window.__forceAuto=true;window.__workerURL=URL.createObjectURL(new Blob([${JSON.stringify(MOCK)}],{type:'text/javascript'}));
const W=window.Worker;window.Worker=function(u,o){const w=new W(u);window.__w=w;return w};
navigator.mediaDevices.getUserMedia=async()=>{const ac=new AudioContext();const o=ac.createOscillator();const d=ac.createMediaStreamDestination();o.connect(d);o.start();return d.stream};`;
const V=(i,j=0)=>{const v=new Array(256).fill(0);v[i]=1;if(j){v[i]=0.95;v[j]=0.31}return v};
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
let bad=0;const check=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)bad++};
for(const [dev,tag] of [['iPad (gen 7)','ipad'],['iPhone 13','phone']]){console.log('=== '+tag);
 const ctx=await b.newContext({...devices[dev]});await ctx.addInitScript(INIT);const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
 const W=ms=>p.waitForTimeout(ms);const txt=async()=>(await p.locator('#log').innerText()).replace(/\n+/g,' | ');
 const say=async(text,emb,secs)=>{await p.evaluate(([t,e,s])=>window.__w.postMessage({type:'say',text:t,emb:e,secs:s}),[text,emb,secs]);await W(80)};
 await p.goto(PAGE);await W(200);
 check(await p.evaluate(()=>document.body.classList.contains('auto')),'1 opens in automatic mode');
 await p.evaluate(()=>window.__w.postMessage({type:'go-ready'}));await W(20);
 check((await p.locator('#preptxt').innerText()).includes('40 of 76 MB'),'2 first-time download progress is shown');
 await W(150);check(await p.locator('#prep').isHidden(),'3 progress goes away when ready');
 await p.screenshot({path:`/tmp/auto-${tag}-1.png`});
 await p.tap('#go');await W(200);check((await p.locator('#stxt').textContent())=='Listening','4 Start listens');
 await say('Hello Mum, how are you?',V(1));await say('I am fine thank you.',V(2));await say('Shall we have tea?',V(1,3));
 const t5=await txt();check(/Person 1 \| Hello Mum, how are you\? \| Person 2 \| I am fine thank you\. \| Person 1 \| Shall we have tea\?/.test(t5),'5 two voices get two names, and the first voice is recognised again: '+t5);
 await say('Yes.',V(9),0.7);check((await txt()).endsWith('Person 1 | Shall we have tea? | Not sure who | Yes.'),'6 a short "yes" it cannot place says "Not sure who" (no new person, no guess)');
 await p.tap('.blk:last-child .who');await W(150);check(await p.locator('#nameIn').isHidden()&&await p.locator('#reChips').isVisible(),'6b tapping "Not sure who" asks who said it, with no rename box');
 await p.tap('#reChips button:has-text("Person 2")');await W(150);check((await txt()).endsWith('Person 2 | Yes.'),'6c one tap puts the right name on it');
 const amb=[...new Array(256)].map((_,i)=>i==1||i==2?0.7071:0);await say('Maybe later.',amb,3);
 check((await txt()).endsWith('Not sure who | Maybe later.'),'6d a voice that matches two people equally gets no name rather than a guess');
 check((await p.locator('#chips').innerText()).match(/Person/g).length==2,'7 bottom shows the 2 people');
 await p.tap('.blk .who:has-text("Person 1") >> nth=0');await W(150);await p.fill('#nameIn','Mum');await p.tap('#nameOk');await W(150);
 check((await txt()).startsWith('Mum | Hello Mum'),'8 renaming shows everywhere');check(await p.evaluate(()=>!document.querySelector('.sheet.open')),'9 sheet closed');
 await say('Did anyone feed the cat?',V(4));check((await txt()).endsWith('Not sure who | Did anyone feed the cat?')&&!(await p.locator('#chips').innerText()).includes('Person 3'),'10 once someone is named, a new voice is not invented as Person 3: it says Not sure who');
 await p.tap('.blk:last-child .who');await W(150);await p.tap('#reChips button:has-text("Mum")');await W(150);
 const t11=await txt();check(t11.endsWith('Mum | Did anyone feed the cat?')&&!(await p.locator('#chips').innerText()).includes('Person 3'),'11 fixing a mistake moves the words and removes the extra person');
 await say('The cat was fed at noon.',V(4));check((await txt()).endsWith('Did anyone feed the cat? The cat was fed at noon.'),'12 after the fix, that voice is recognised as Mum');
 await p.screenshot({path:`/tmp/auto-${tag}-2.png`});
 await p.tap('#newc');await p.tap('#newc');await W(150);
 check((await txt()).startsWith('Tap Start'),'13 Clear clears the words');
 const chips=await p.locator('#chips').innerText();check(chips.includes('Mum')&&!chips.includes('Person 2'),'14 named people are kept, unnamed ones forgotten: '+chips.replace(/\n/g,' '));
 await say('Back again',V(1));check((await txt())=='Mum | Back again','15 still listening after Clear, Mum recognised');
 await p.tap('#go');await W(100);
 await p.reload();await W(200);await p.evaluate(()=>window.__w.postMessage({type:'go-ready'}));await W(250);await p.tap('#go');await W(150);
 await say('Morning everyone',V(1));const t16=await txt();check(t16=='Mum | Morning everyone','16 next day: the screen starts empty and Mum is recognised by voice without tapping: '+t16);
 check(!(await p.evaluate(()=>localStorage.getItem('cap.entries'))),'16b no conversation text is saved on the device');
 check((await p.locator('#newc').innerText())=='Clear'&&await p.locator('#level').isHidden(),'16c the bottom bar is just Start/Stop and Clear: '+JSON.stringify([await p.locator('#newc').innerText(),await p.locator('#level').isHidden()]));
 await p.tap('#openSet');await W(100);await p.tap('#mode button[data-v=tap]');await W(100);await p.tap('#set [data-close]');await W(100);
 check(!(await p.evaluate(()=>document.body.classList.contains('auto')))&&(await p.locator('#chips').innerText()).includes('+ Add person'),'17 switching to Tap a name shows the tap buttons');
 await p.tap('#openSet');await W(100);await p.tap('#mode button[data-v=auto]');await p.tap('#set [data-close]');await W(100);
 check(await p.evaluate(()=>document.body.classList.contains('auto')),'18 and back to Automatic');
 console.log('ERRORS',errs);if(errs.length)bad++;await ctx.close();
 // models fail to load -> falls back to tap
 const c2=await b.newContext({...devices[dev]});await c2.addInitScript(INIT);const p2=await c2.newPage();await p2.goto(PAGE);await p2.waitForTimeout(200);
 await p2.evaluate(()=>window.__w.postMessage({type:'go-fail'}));await p2.waitForTimeout(150);
 check(!(await p2.evaluate(()=>document.body.classList.contains('auto')))&&(await p2.locator('#msg').innerText()).includes('tap-a-name'),'19 if the models cannot load, it falls back to tapping names and says so');
 await c2.close()}
console.log(bad?'FAILURES: '+bad:'ALL PASS');await b.close()})();
