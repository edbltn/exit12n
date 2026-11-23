// Static, bounded transfer of the existing browser identity between the two sites.
// These function bodies are serialized into the two pages and run before the app.
const MAX = 400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KEYS = ['exit12n.deviceId','exit12n.name','exit12n.name.asked','exit12n.name.asked.exit12n','exit12n.layers.trees','exit12n.layers.buildings','exit12n.camera-tip.dismissed','exit12n.hint.selected','exit12n.add-menu.open','exit12n.hidden','exit12n.voiceTold','exit12n.voiceDevice','exit12n.voiceLabel','exit12n.voiceLog','exit12n.voiceLog:https://exit12n-api-katze52zaq-uc.a.run.app/api'];

function sender(destination: string, oldPath: string, max: number, idPattern: string, keys: string[]) {
  const original = location.hash;
  // A forged incoming #handoff must never be carried through a trusted redirect.
  const safeHash = original.startsWith('#handoff=') ? '' : original;
  const relative = location.pathname.startsWith(oldPath) ? location.pathname.slice(oldPath.length) : '';
  const target = destination + '/' + relative + location.search;
  let hasIdentity = false;
  const stay = () => { document.body.textContent = 'Your saved data could not be transferred. '; const link=document.createElement('a'); link.href=oldPath+'legacy/'; link.textContent='Open the old site'; document.body.append(link); };
  try {
    const values: Record<string,string> = Object.create(null);
    const id = localStorage.getItem('exit12n.deviceId');
    if (!id || !new RegExp(idPattern, 'i').test(id)) { location.replace(target + safeHash); return; }
    hasIdentity = true;
    if (safeHash.length > 4096) { stay(); return; }
    for (const key of keys) {
      const value = localStorage.getItem(key);
      if (value === null) continue;
      // The historic queue was shared with other areas: transfer only Exit 12N.
      if (key === 'exit12n.voiceLog') {
        const records = JSON.parse(value);
        if (!Array.isArray(records)) throw new Error('invalid old queue');
        const mine = records.filter(r => r && typeof r === 'object' && r.area === '');
        if (mine.length) values[key] = JSON.stringify(mine);
      } else values[key] = value;
    }
    const payload = JSON.stringify({ type: 'exit12n-handoff', version: 1, at: Date.now(), hash: safeHash, values });
    const bytes = new TextEncoder().encode(payload);
    if (bytes.length > max) { stay(); return; }
    let binary = ''; for (const b of bytes) binary += String.fromCharCode(b);
    const encoded = btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
    location.replace(target + '#handoff=' + encoded);
  } catch { if (hasIdentity) stay(); else location.replace(target + safeHash); }
}

function receiver(trustedOrigin: string, max: number, idPattern: string, keys: string[]) {
  const fragment = location.hash;
  if (!fragment.startsWith('#handoff=')) return;
  // Remove the bearer material before inspecting referrer, storage, or payload.
  const clean = new URL(location.href); clean.hash = '';
  history.replaceState(history.state, '', clean.href);
  const fallback = () => { const add = () => { const p=document.createElement('p'); p.textContent='Saved browser data could not be transferred. '; const a=document.createElement('a'); a.href=trustedOrigin+'/exit12n/legacy/'; a.textContent='Open the old site'; p.append(a); document.body.prepend(p); }; if (document.body) add(); else document.addEventListener('DOMContentLoaded',add,{once:true}); };
  try {
    if (new URL(document.referrer).origin !== trustedOrigin) { fallback(); return; }
    const encoded = fragment.slice(9);
    if (!encoded || encoded.length > Math.ceil(max * 4 / 3) + 4 || !/^[A-Za-z0-9_-]+$/.test(encoded)) { fallback(); return; }
    const binary = atob(encoded.replace(/-/g,'+').replace(/_/g,'/') + '='.repeat((4-encoded.length%4)%4));
    if (binary.length > max) { fallback(); return; }
    const data = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(binary, c => c.charCodeAt(0))));
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.type !== 'exit12n-handoff' || data.version !== 1 || !Number.isSafeInteger(data.at) || Date.now() - data.at > 300000 || data.at > Date.now() + 30000 || typeof data.hash !== 'string' || (data.hash && !data.hash.startsWith('#')) || data.hash.startsWith('#handoff=') || data.hash.length > 4096 || !data.values || typeof data.values !== 'object' || Array.isArray(data.values)) { fallback(); return; }
    const values = data.values as Record<string,unknown>;
    if (Object.keys(data).some(k => !['type','version','at','hash','values'].includes(k)) || Object.keys(values).some(k => !keys.includes(k)) || Object.keys(values).some(k => typeof values[k] !== 'string') || !new RegExp(idPattern,'i').test(String(values['exit12n.deviceId'] ?? ''))) { fallback(); return; }
    for (const [key, raw] of Object.entries(values)) {
      const value = raw as string;
      if (key === 'exit12n.voiceLog' || key.includes('voiceLog:')) {
        if (value.length > 350000) { fallback(); return; }
        const queue = JSON.parse(value); if (!Array.isArray(queue) || queue.length > 40 || queue.some(item => !item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || item.id.length > 80)) { fallback(); return; }
      } else if (value.length > 8192) { fallback(); return; }
      if (key === 'exit12n.name' && value.length > 128) { fallback(); return; }
      if ((key.startsWith('exit12n.layers.') || key.startsWith('exit12n.name.asked') || key === 'exit12n.camera-tip.dismissed' || key === 'exit12n.hint.selected' || key === 'exit12n.voiceTold') && !/^[01]$/.test(value)) { fallback(); return; }
      if (key === 'exit12n.hidden' || key === 'exit12n.add-menu.open') {
        const list = JSON.parse(value); if (!Array.isArray(list) || list.length > 500 || list.some(item => typeof item !== 'string' || item.length > 256)) { fallback(); return; }
      }
    }
    if (data.hash) { clean.hash=data.hash; history.replaceState(history.state, '', clean.href); }
    if (localStorage.getItem('exit12n.deviceId') !== null) return;
    // Never silently strand a queue when this destination already has one.
    for (const key of keys) {
      if ((key === 'exit12n.voiceLog' || key.includes('voiceLog:')) && Object.hasOwn(values,key)) {
        const existing=localStorage.getItem(key);
        if (existing !== null && existing !== values[key]) { fallback(); return; }
      }
    }
    // Write the identity last: a failed preference write must not leave a partly
    // migrated identity, and pre-existing destination preferences always win.
    for (const key of keys) if (key !== 'exit12n.deviceId' && Object.hasOwn(values,key) && localStorage.getItem(key) === null) localStorage.setItem(key, values[key] as string);
    localStorage.setItem('exit12n.deviceId', values['exit12n.deviceId'] as string);
  } catch { fallback(); /* Referrer, storage or decoding unavailable: do not accept identity. */ }
}

export function receiverSource(trusted = 'https://sphericalharmonics.org'): string {
  return `(${receiver.toString()})(${JSON.stringify(trusted)},${MAX},${JSON.stringify(UUID.source)},${JSON.stringify(KEYS)});`;
}
export function redirectPage(destination = 'https://exit12n.org', oldPath = '/exit12n/'): string {
  const script = `(${sender.toString()})(${JSON.stringify(destination)},${JSON.stringify(oldPath)},${MAX},${JSON.stringify(UUID.source)},${JSON.stringify(KEYS)});`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="origin"><title>Exit 12N has moved</title></head><body><p>Exit 12N has moved. <a href="${destination}/">Open the new site</a>.</p><script>${script.replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
}
/** The canonical address and the preview's: the page's own path on the domain ("/" when the app was the root, "/map/" under the front page). */
export function rootMetadata(html: string, path = '/'): string {
  const url = 'https://exit12n.org' + path;
  const tags = `<link rel="canonical" href="${url}">\n<meta property="og:url" content="${url}">`;
  return html.replace('</head>', `${tags}\n</head>`);
}
