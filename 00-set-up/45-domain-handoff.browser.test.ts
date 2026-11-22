// Browser test of the identity handoff between the old origin and exit12n.org: real chromium and webkit, its own API. It is
// skipped in the ordinary vitest run because it starts a browser and servers, which only the headless lock allows: run it
// inside the lock with  EXIT12N_BROWSER_TESTS=1 npx vitest run --maxWorkers=2 00-set-up/45-domain-handoff.browser.test.ts
const on = process.env.EXIT12N_BROWSER_TESTS === '1';
import { createServer, type Server } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, webkit, type BrowserType } from 'playwright';
import { receiverSource, redirectPage } from './45-domain-handoff';

let old: Server, next: Server, oldOrigin: string, newOrigin: string, apiPort: number, api: ChildProcess, scratch: string;
const id='11111111-1111-4111-8111-111111111111', own='22222222-2222-4222-8222-222222222222';
const listen = (s: Server) => new Promise<number>(resolve => s.listen(0,'127.0.0.1',()=>resolve((s.address() as {port:number}).port)));
const payload=(at=Date.now())=>Buffer.from(JSON.stringify({type:'exit12n-handoff',version:1,at,hash:'#view',values:{'exit12n.deviceId':id,'exit12n.name':'Maya'}})).toString('base64url');
beforeAll(async () => {
  if (!on) return;
  scratch=mkdtempSync(join(tmpdir(),'exit12n-handoff-'));
  const probe=createServer(); apiPort=await listen(probe); await new Promise<void>(r=>probe.close(()=>r()));
  const code="import sys,runpy; sys.path.insert(0,'10-fetch-the-ground'); sys.path.insert(0,'40-vote-on-proposals'); runpy.run_path('00-set-up/05-find-numbered-modules.py'); import uvicorn; from serve_the_votes import app; uvicorn.run(app,host='127.0.0.1',port="+apiPort+",log_level='error')";
  api=spawn('uv',['run','--no-project','python','-c',code],{env:{...process.env,EXIT12N_DB_PATH:join(scratch,'test.sqlite'),EXIT12N_DATABASE_URL:'',EXIT12N_ENV:'test'},stdio:'ignore'});
  for(let i=0;i<100;i++){try{if((await fetch(`http://127.0.0.1:${apiPort}/api/health`)).ok)break;}catch{} await new Promise(r=>setTimeout(r,100)); if(i===99)throw new Error('local API did not start');}
  old=createServer((req,res)=>{
    res.setHeader('Content-Type','text/html');
    if (req.url?.startsWith('/exit12n/')) return res.end(redirectPage(newOrigin,'/exit12n/'));
    if (req.url?.startsWith('/trusted')) return res.end(`<a id="go" href="${newOrigin}/?p=abc#handoff=${payload(Date.now()-301000)}">expired</a>`);
    if (req.url?.startsWith('/hostile')) return res.end(`<a id="go" href="${newOrigin}/#handoff=${payload()}">attack</a>`);
    return res.end('<title>old</title>');
  });
  next=createServer((req,res)=>{
    if(req.url?.startsWith('/api/')) { const chunks:Buffer[]=[]; req.on('data',c=>chunks.push(c)); req.on('end',()=>{ void (async()=>{ const upstream=await fetch(`http://127.0.0.1:${apiPort}${req.url}`,{method:req.method,headers:{'content-type':req.headers['content-type'] || 'application/json','x-voter-id':String(req.headers['x-voter-id']||'')},body:['GET','HEAD'].includes(req.method||'GET')?undefined:Buffer.concat(chunks)});res.statusCode=upstream.status;res.setHeader('content-type','application/json');res.end(await upstream.text()); })().catch(()=>{res.statusCode=502;res.end();}); });return; }
    res.setHeader('Content-Type','text/html');res.end(`<html><head><script>${receiverSource(oldOrigin)}</script></head><body>ready</body></html>`);
  });
  const a=await listen(old),b=await listen(next);oldOrigin=`http://127.0.0.1:${a}`;newOrigin=`http://127.0.0.1:${b}`;
});
afterAll(async()=>{if(!on)return;await Promise.all([new Promise<void>(r=>old.close(()=>r())),new Promise<void>(r=>next.close(()=>r()))]);api?.kill('SIGTERM');rmSync(scratch,{recursive:true,force:true});});

for(const [name,engine] of [['chromium',chromium],['webkit',webkit]] as const) describe.skipIf(!on)(name,()=>{
  it('moves an old identity, preserves path/query/hash and rejects fixation, replay and expiry',async()=>{
    const browser=await (engine as BrowserType).launch({headless:true});
    try {
      const proposal={id:'domain-'+name,kind:'point',typeId:'add-tree',widthM:1.5,shape:'circle',color:'#6f9b2c',coords:[[1,2,3.5]]};
      const create=await fetch(`http://127.0.0.1:${apiPort}/api/submissions`,{method:'POST',headers:{'content-type':'application/json','x-voter-id':id},body:JSON.stringify(proposal)}); expect(create.status).toBe(201);
      const context=await browser.newContext();const page=await context.newPage();
      await page.goto(oldOrigin+'/seed');await page.evaluate(v=>{localStorage.setItem('exit12n.deviceId',v);localStorage.setItem('exit12n.name','Maya');},id);
      await page.goto(oldOrigin+'/exit12n/map?p=abc#view');await page.waitForURL(newOrigin+'/map?p=abc#view');
      expect(await page.evaluate(()=>[localStorage.getItem('exit12n.deviceId'),localStorage.getItem('exit12n.name')])).toEqual([id,'Maya']);
      const access=await page.evaluate(async proposal=>{const h={'content-type':'application/json','X-Voter-Id':localStorage.getItem('exit12n.deviceId')!}; const edit=await fetch('/api/submissions/'+proposal.id,{method:'PUT',headers:h,body:JSON.stringify({...proposal,widthM:4})}); const vote=await fetch('/api/submissions/'+proposal.id+'/vote',{method:'POST',headers:h,body:JSON.stringify({dir:-1})}); return [edit.status,vote.status];},proposal);
      expect(access).toEqual([200,200]);
      await page.evaluate(v=>localStorage.setItem('exit12n.deviceId',v),own);
      await page.goto(oldOrigin+'/exit12n/?p=abc#view');await page.waitForURL(newOrigin+'/?p=abc#view');
      expect(await page.evaluate(()=>localStorage.getItem('exit12n.deviceId'))).toBe(own);
      await page.evaluate(()=>localStorage.clear());
      await page.goto(`http://localhost:${new URL(oldOrigin).port}/hostile`);await page.locator('#go').click();await page.waitForURL(newOrigin+'/');
      expect(await page.evaluate(()=>localStorage.getItem('exit12n.deviceId'))).toBeNull();
      await page.goto(oldOrigin+'/trusted');await page.locator('#go').click();await page.waitForURL(newOrigin+'/?p=abc');
      expect(await page.evaluate(()=>localStorage.getItem('exit12n.deviceId'))).toBeNull();
      await context.close();
      const blocked=await browser.newContext(); const blockedPage=await blocked.newPage();
      await blockedPage.addInitScript((origin)=>{if(location.origin===origin)Object.defineProperty(window,'localStorage',{get(){throw new Error('blocked');}});},oldOrigin);
      await blockedPage.goto(oldOrigin+'/exit12n/?p=old#view');await blockedPage.waitForURL(newOrigin+'/?p=old#view');
      expect(await blockedPage.evaluate(()=>localStorage.getItem('exit12n.deviceId'))).toBeNull();
      await blocked.close();
      const blockedTarget=await browser.newContext(); const bp=await blockedTarget.newPage();
      await bp.goto(oldOrigin+'/seed'); await bp.evaluate(v=>localStorage.setItem('exit12n.deviceId',v),id);
      await bp.addInitScript((origin)=>{if(location.origin===origin)Object.defineProperty(window,'localStorage',{get(){throw new Error('blocked');}});},newOrigin);
      await bp.goto(oldOrigin+'/exit12n/?p=blocked#view');await bp.waitForURL(newOrigin+'/?p=blocked#view');
      expect(await bp.locator('a', {hasText:'Open the old site'}).getAttribute('href')).toBe(oldOrigin+'/exit12n/legacy/');
      await bp.goto(oldOrigin+'/seed');expect(await bp.evaluate(()=>localStorage.getItem('exit12n.deviceId'))).toBe(id);
      await blockedTarget.close();
      const forged=await browser.newContext(); const fp=await forged.newPage();
      await fp.goto(oldOrigin+'/exit12n/?p=old#handoff='+payload());await fp.waitForURL(newOrigin+'/?p=old');
      expect(await fp.evaluate(()=>localStorage.getItem('exit12n.deviceId'))).toBeNull();await forged.close();
    } finally { await browser.close(); }
  },60000);
});
