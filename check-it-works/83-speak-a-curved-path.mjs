// Headless acceptance: speech -> paired ground ends -> Confirm -> routed, editable, votable persisted line.
// --url LOCAL|STAGING --api URL --out shots/voice-paths.png [--gl metal|swiftshader] [--staging]
// Refuses production/Riverside writes. Run under lockf /tmp/exit12n-headless.lock; cleans up its identifiable rows.
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1]; };
const url = new URL(opt("--url", "http://localhost:5173/")), out = opt("--out", "shots/voice-paths.png");
let api = opt("--api", null), me;
const local = ["localhost", "127.0.0.1"].includes(url.hostname);
if (!local && !(args.includes("--staging") && url.hostname === "sphericalharmonics.org" && url.pathname.startsWith("/exit12n-staging/"))) throw new Error("This write check needs a local scratch stack or explicit --staging at /exit12n-staging/");
if (local && (url.port === "5173" || (api && new URL(api).port === "5112"))) throw new Error("Use an isolated local stack");
url.searchParams.set("tip", "0"); url.searchParams.set("pitch", "89");
mkdirSync(dirname(out), { recursive: true });
const ramp = JSON.parse(readFileSync(new URL("../10-fetch-the-ground/data/site.json", import.meta.url), "utf8")).ramp[1];
const results = { verdicts: [], errors: [], commands: [] }, made = new Set();
function check(name, ok, detail) { results.verdicts.push({ name, ok, detail }); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); if (!ok) throw new Error(name); }
function distance(p, a, b) { const dx = b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy))); return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy); }
const gl = opt("--gl", "swiftshader");
const browser = await chromium.launch({ headless: true, args: gl === "metal" ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-webgl"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-webgl"] });
try {
 const context = await browser.newContext({ viewport: { width: 1300, height: 1000 }, deviceScaleFactor: 1 });
 await context.addInitScript(() => {
  localStorage.setItem("exit12n.name", "Voice path acceptance");
  class Recognition { start() { window.__pathListening=this; } stop() { this.onend?.(); window.__pathListening=null; } abort() { this.stop(); } }
  window.SpeechRecognition=Recognition; window.webkitSpeechRecognition=Recognition;
 });
 const page = await context.newPage();
 page.on("pageerror", e => results.errors.push(e.message));
 page.on("request", r => { if (!api && /\/submissions(?:\?|$)/.test(r.url())) api=r.url().split("/submissions")[0]; });
 page.on("response", r => { if (r.request().method()==="POST" && /\/submissions$/.test(r.url()) && r.ok()) void r.json().then(s=>made.add(s.id)).catch(()=>{}); });
 async function ready() { await page.waitForFunction(() => window.exit12n?.voice && window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180000 }); }
 await page.goto(url.toString(), { waitUntil: "load" }); await ready();
 check("Exit 12N map", (await page.evaluate(()=>document.body.dataset.area)) !== "riverside-85-120", "path checks only on Exit 12N");
 me=await page.evaluate(()=>localStorage.getItem("exit12n.deviceId"));
 const count=()=>page.evaluate(()=>window.exit12n.tools.submissions().length);
 async function speak(text, pair=true) {
  await page.locator("#voice-mic").click(); await page.waitForFunction(()=>!!window.__pathListening);
  const decided=page.waitForResponse(r=>r.url().endsWith("/decide") && r.request().method()==="POST");
  const route=pair?page.waitForResponse(r=>r.url().endsWith("/decide/route")):Promise.resolve(null);
  await page.evaluate(text=>{window.__pathListening.onresult({resultIndex:0,results:[Object.assign([{transcript:text}],{isFinal:true})]});document.getElementById("voice-send").click();},text);
  const [d,r]=await Promise.all([decided,route]);
  const view=await(await page.waitForFunction(()=>{const v=window.exit12n.voice.view();return ["confirm","said"].includes(v.state)?v:null;},null,{timeout:12000})).jsonValue();
  const got={text,decision:await d.json(),route:r?await r.json():null,view};results.commands.push(got);return got;
 }
 const before=await count();
 const exact=await speak("add a bike path from the bottom of exit 12n to the top");
 check("Two named ends before any write", exact.view.state==="confirm" && exact.route?.status==="route" && await count()===before, exact.view.line);
 await page.locator("#voice-confirm").click();
 await page.waitForFunction(()=>{const t=window.exit12n.tools,s=t.selected();return s?.kind==="line" && s.votes.some(v=>v.dir===1) && t.writesInFlight()===0;},null,{timeout:15000});
 let line=await page.evaluate(()=>window.exit12n.tools.selected()); made.add(line.id);
 check("One bike path with two waypoints and author vote", await count()===before+1 && line.typeId==="add-bike-lane" && line.waypoints?.length===2 && line.coords.length>20 && line.votes.some(v=>v.dir===1), `${line.kind}, ${line.coords.length} samples, ${line.waypoints?.length} waypoints`);
 const ends=[exact.route.from,exact.route.to];
 check("Precise ground endpoints", ends.every((p,i)=>Math.hypot(line.waypoints[i][0]-p.x,line.waypoints[i][1]-p.y)<0.75) && [0,line.coords.length-1].every((j,i)=>Math.hypot(line.coords[j][0]-line.waypoints[i][0],line.coords[j][1]-line.waypoints[i][1])<0.1), JSON.stringify(line.waypoints));
 const deviations=line.coords.map(p=>Math.min(...ramp.slice(1).map((b,i)=>distance(p,ramp[i],b))));
 results.measurement={maxOffRampM:Math.max(...deviations),over10mPercent:100*deviations.filter(d=>d>10).length/deviations.length,routeStats:await page.evaluate(()=>window.exit12n.tools.routeStats),points:line.coords.length};
 check("Follows the ramp curve", results.measurement.maxOffRampM<8 && results.measurement.over10mPercent===0, JSON.stringify(results.measurement));
 results.original=line;
 await page.evaluate(()=>{const x=window.exit12n;x.state.layers.trees=false;x.state.layers.buildings=false;x.rig.goTo({x:-270,y:-405,headingDeg:0,distance:1100},false);x.tools.select(null);x.requestRender();});
 await page.screenshot({path:out});
 await page.reload({waitUntil:"load"}); await ready();
 await page.waitForFunction(id=>window.exit12n.tools.submissions().some(s=>s.id===id),line.id);
 const loaded=await page.evaluate(id=>{const x=window.exit12n; x.tools.select(id);return x.tools.selected();},line.id);
 check("Reload preserves curved geometry and ends", JSON.stringify(loaded.coords)===JSON.stringify(line.coords) && loaded.waypoints.length===2, loaded.id);
 for(const end of ["start","end"]) {
  const at=end==="start"?line.coords[3]:line.coords.at(-4);
  line=await page.evaluate(async({id,end,at})=>{const x=window.exit12n;return x.tools.moveEnd(id,end,x.grid.local.toLatLon(at[0],at[1]));},{id:line.id,end,at});
  check(`Editable ${end} waypoint`,line.waypoints.length===2, JSON.stringify(line.waypoints[end==="start"?0:1]));
 }
 const mid=line.coords[Math.floor(line.coords.length*0.55)];
 line=await page.evaluate(async({id,mid})=>{const x=window.exit12n,p=x.grid.local.toLatLon(mid[0],mid[1]),q=x.grid.local.toLatLon(mid[0]+0.5,mid[1]);return x.tools.bendLine(id,p,q);},{id:line.id,mid});
 check("Body bend reuses waypoint UI",line.waypoints.length===3, `${line.waypoints.length} editable waypoints after bend`);
 await page.evaluate(mid=>{const x=window.exit12n;x.rig.goTo({x:mid[0],y:mid[1],headingDeg:0,distance:130},false);x.requestRender();},mid);
 await page.screenshot({path:out.replace(/\.png$/,"-bend.png")});
 const voter=`voice-path-acceptance-${Date.now()}`;
 const voted=await fetch(`${api}/submissions/${line.id}/vote`,{method:"POST",headers:{"Content-Type":"application/json","X-Voter-Id":voter},body:JSON.stringify({dir:1})});
 check("Another visitor can vote",voted.ok,`HTTP ${voted.status}`);
 await fetch(`${api}/submissions/${line.id}/vote`,{method:"POST",headers:{"Content-Type":"application/json","X-Voter-Id":voter},body:JSON.stringify({dir:0})});
 const n=await count();
 const failed=await speak("add a bike path from the moon to the top");
 check("Unknown end asks without a point or partial path",failed.view.state==="said" && await count()===n && !await page.evaluate(()=>window.exit12n.voice.confirm()),failed.view.line);
 const missing=await speak("add a bike path",false);
 check("Missing ends ask",missing.view.state==="said" && /start.*end/i.test(missing.view.line) && await count()===n,missing.view.line);
 await page.evaluate(()=>window.exit12n.rig.goTo({x:-370,y:-650,headingDeg:0,distance:250},false));
 const courts=await speak("add a bike path from the tennis courts to 120th street");
 check("Different features resolve together",courts.view.state==="confirm" && courts.route?.from?.label.toLowerCase().includes("tennis") && courts.route?.to?.label.includes("120"),courts.view.line);
 await page.locator("#voice-confirm").click();
 await page.waitForFunction(old=>window.exit12n.tools.selected()?.id!==old && window.exit12n.tools.selected()?.kind==="line" && window.exit12n.tools.writesInFlight()===0,line.id,{timeout:15000});
 const other=await page.evaluate(()=>window.exit12n.tools.selected());made.add(other.id);
 check("Courts-to-street places a path",other.waypoints?.length===2 && other.kind==="line",other.id);
 check("No page errors",results.errors.length===0,results.errors.join(" | ")||"none");
} catch(e) { results.failure=String(e.stack??e); console.error(results.failure); process.exitCode=1; }
finally {
 for(const id of made) { const r=await fetch(`${api}/submissions/${id}`,{method:"DELETE",headers:{"X-Voter-Id":me??""}}).catch(()=>null); if(!r?.ok){console.error(`cleanup failed ${id}: ${r?.status}`);process.exitCode=1;} }
 await browser.close(); writeFileSync(out.replace(/\.png$/,".json"),JSON.stringify(results,null,2));
}
