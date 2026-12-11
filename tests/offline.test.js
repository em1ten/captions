// Offline check: load once online, then cut the network and reload. The app, its worker and the speech
// library must all come from the device. (The library is a stand-in here; real model files are kept
// by the library's own store, which the real-model check covers.)
// Run: serve the app folder on http://localhost:8123, then node tests/offline.test.js
const {chromium,devices}=require('playwright-core');
const STUB=`export const env={};export class Tensor{constructor(t,d,s){this.data=d}}
export async function pipeline(){return async()=>({text:"hello there"})}
export const AutoProcessor={from_pretrained:async()=>async()=>({})};
export const AutoModel={from_pretrained:async n=>n.includes("silero")?async()=>({output:{data:[0.01]},stateN:null}):async()=>({last_hidden_state:{data:new Float32Array(256).fill(0.0625)}})};`;
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome',args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
let bad=0;const check=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)bad++};
for(const [dev,tag] of [['iPad (gen 7)','ipad'],['iPhone 13','phone']]){console.log('=== '+tag);
 const ctx=await b.newContext({...devices[dev],serviceWorkers:'allow'});
 await ctx.addInitScript(()=>{navigator.mediaDevices.getUserMedia=async()=>{const ac=new AudioContext();const o=ac.createOscillator();const d=ac.createMediaStreamDestination();o.connect(d);o.start();return d.stream}});
 let cdn=0;await ctx.route('https://cdn.jsdelivr.net/**',r=>{cdn++;r.fulfill({status:200,contentType:'application/javascript',body:STUB,headers:{'access-control-allow-origin':'*'}})});
 await ctx.route('https://fonts.googleapis.com/**',r=>r.fulfill({status:200,contentType:'text/css',body:'',headers:{'access-control-allow-origin':'*'}}));
 const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));const W=ms=>p.waitForTimeout(ms);
 await p.goto('http://localhost:8123/?first',{waitUntil:'domcontentloaded'});await W(1500);
 check(await p.evaluate(()=>navigator.serviceWorker.ready.then(r=>!!r.active)),'1 the offline helper is installed on the first visit');
 await p.reload({waitUntil:'domcontentloaded'});await W(1500);
 check(await p.evaluate(()=>!!navigator.serviceWorker.controller),'2 it looks after the page from the second visit');
 check(await p.locator('#prep').isHidden()&&await p.evaluate(()=>document.body.classList.contains('auto')),'3 online: automatic mode is ready');
 const before=cdn;await ctx.unrouteAll({behavior:'ignoreErrors'});await ctx.setOffline(true);
 await p.goto('http://localhost:8123/?offline',{waitUntil:'domcontentloaded'});await W(2500);
 check((await p.title())=='CMChat','4 offline: the app still opens');
 check(await p.evaluate(()=>document.body.classList.contains('auto'))&&!(await p.locator('#msg').isVisible()),'5 offline: still automatic, no "couldn\'t start" message: '+(await p.locator('#msg').innerText().catch(()=>'')));
 check(await p.locator('#prep').isHidden(),'6 offline: the speech models are ready');
 await p.tap('#go');await W(500);check((await p.locator('#stxt').textContent())=='Listening','7 offline: Start listens');
 await p.screenshot({path:`/tmp/offline-${tag}.png`});
 check(errs.length==0,'8 no page errors: '+errs.join('; '));
 await ctx.close()}
await b.close();console.log(bad?`${bad} FAILED`:'ALL PASS');process.exit(bad?1:0)})();
