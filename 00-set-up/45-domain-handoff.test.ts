import { describe, expect, it } from 'vitest';
import { receiverSource, redirectPage, rootMetadata } from './45-domain-handoff';

describe('domain handoff pages', () => {
  it('puts fixed canonical metadata into the root export', () => {
    const html = rootMetadata('<html><head><title>Exit</title></head></html>');
    expect(html).toContain('<link rel="canonical" href="https://exit12n.org/">');
    expect(html).toContain('<meta property="og:url" content="https://exit12n.org/">');
  });
  it('names the page at its own path when the app lives under /map/', () => {
    const html = rootMetadata('<html><head><title>Exit</title></head></html>', '/map/');
    expect(html).toContain('<link rel="canonical" href="https://exit12n.org/map/">');
    expect(html).toContain('<meta property="og:url" content="https://exit12n.org/map/">');
  });
  it('makes a static redirect with an origin referrer policy and bounded migration', () => {
    const html = redirectPage();
    expect(html).toContain('<meta name="referrer" content="origin">');
    expect(html).toContain('https://exit12n.org');
    expect(html).toContain('location.replace(');
  });
  it('provides a receiver that uses the trusted origin and removes the fragment', () => {
    expect(receiverSource()).toContain('https://sphericalharmonics.org');
    expect(receiverSource()).toContain('replaceState');
  });
});

describe('production API allowlist deploy configuration', () => {
  it('keeps old and new origins in one gcloud environment value', async () => {
    const { readFileSync } = await import('node:fs');
    const script=readFileSync(new URL('../70-deploy-the-prototype/20-deploy-the-api.sh',import.meta.url),'utf8');
    expect(script).toContain('SITE_ORIGIN="$SITE_ORIGIN,https://exit12n.org"');
    expect(script).toContain('^|^EXIT12N_ALLOWED_ORIGINS=$SITE_ORIGIN|EXIT12N_ENV=');
    expect(script).toContain('--set-env-vars "$env"');
  });
});

describe('the early receiver', () => {
  it('only imports a fresh, bounded handoff from the old origin and strips it before storage', async () => {
    const { runInNewContext } = await import('node:vm');
    const id='11111111-1111-4111-8111-111111111111';
    const wire=(at: number, values: Record<string, unknown>) => Buffer.from(JSON.stringify({type:'exit12n-handoff',version:1,at,hash:'#view',values})).toString('base64url');
    const run=(referrer: string, hash: string, existing: string | null = null) => {
      let current=existing; const seen:string[]=[];
      const location={hash, href:'https://exit12n.org/?p=abc'+hash,pathname:'/',search:'?p=abc'};
      const history={state:null,replaceState:(_s:unknown,_t:string,url:string)=>seen.push(url)};
      const document={referrer,body:{prepend:()=>{}},createElement:()=>({append:()=>{}})};
      const localStorage={getItem:(k:string)=>k==='exit12n.deviceId'?current:null,setItem:(k:string,v:string)=>{if(k==='exit12n.deviceId')current=v;}};
      runInNewContext(receiverSource(),{location,history,document,localStorage,URL,TextDecoder,Uint8Array,Date,atob,console});
      return {current,seen};
    };
    const fragment='#handoff='+wire(Date.now(),{'exit12n.deviceId':id});
    const accepted=run('https://sphericalharmonics.org/exit12n/',fragment);
    expect(accepted.current).toBe(id);
    expect(accepted.seen[0]).toBe('https://exit12n.org/?p=abc');
    expect(accepted.seen.at(-1)).toBe('https://exit12n.org/?p=abc#view');
    expect(run('https://evil.example/',fragment).current).toBeNull();
    expect(run('https://sphericalharmonics.org/',fragment,'22222222-2222-4222-8222-222222222222').current).toBe('22222222-2222-4222-8222-222222222222');
    expect(run('https://sphericalharmonics.org/','#handoff='+wire(Date.now()-301000,{'exit12n.deviceId':id})).current).toBeNull();
    expect(run('https://sphericalharmonics.org/','#handoff='+wire(Date.now(),{'exit12n.deviceId':id,'evil':'x'})).current).toBeNull();
  });
});

describe('the old-site redirect', () => {
  it('preserves path and query, carries only Exit 12N legacy queue entries, and refuses a forged fragment', async () => {
    const { runInNewContext } = await import('node:vm');
    const id='11111111-1111-4111-8111-111111111111'; let target='';
    const content=redirectPage(); const script=/<script>([\s\S]+)<\/script>/.exec(content)![1]!;
    const values: Record<string,string>={'exit12n.deviceId':id,'exit12n.voiceLog':JSON.stringify([{id:'a',area:''},{id:'b',area:'riverside-85-120'}]),'unrelated':'secret'};
    const location={hash:'#view',pathname:'/exit12n/pair/',search:'?p=abc',replace:(value:string)=>{target=value;}};
    runInNewContext(script,{location,localStorage:{getItem:(key:string)=>values[key]??null},TextEncoder,btoa,Date,document:{}});
    const url=new URL(target); expect(url.pathname).toBe('/pair/'); expect(url.search).toBe('?p=abc');
    const envelope=JSON.parse(Buffer.from(url.hash.slice('#handoff='.length),'base64url').toString('utf8'));
    expect(envelope.hash).toBe('#view');expect(envelope.values['exit12n.deviceId']).toBe(id);
    expect(JSON.parse(envelope.values['exit12n.voiceLog'])).toEqual([{id:'a',area:''}]);
    expect(envelope.values.unrelated).toBeUndefined();
    delete values['exit12n.deviceId']; location.hash='#handoff=attacker';
    runInNewContext(script,{location,localStorage:{getItem:(key:string)=>values[key]??null},TextEncoder,btoa,Date,document:{}});
    expect(target).toBe('https://exit12n.org/pair/?p=abc');
  });
});
