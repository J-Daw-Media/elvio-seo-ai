import test from "node:test";
import assert from "node:assert/strict";
import {buildGrowthReview} from "../src/soroGrowth.js";
import {boundedGrowthHistory} from "../src/productionPublisherJob.js";

const now = new Date("2026-12-17T09:00:00Z");
const path="/wat-kost-een-dj-per-uur";
const row=(date, impressions, clicks=0, keyword="wat kost een dj")=>({
  id:`${date}:${keyword}`, source:"google_search_console", collectionVersion:"gsc-v1", keyword, landingPage:"https://www.djelvio.nl"+path,
  metrics:{keys:[keyword,"https://www.djelvio.nl"+path,date,"DESKTOP","nld"],impressions,clicks},
});
const source=(start,end,evidence)=>({measurementPeriod:{startDate:start,endDate:end},
  sources:[{source:"google_search_console",property:"sc-domain:djelvio.nl",status:"available",rows:evidence.length}],evidence});
const current = source("2026-11-15","2026-12-13",[row("2026-11-15",10),row("2026-12-12",30,3),row("2026-12-12",200,60,"dj elvio")]);
const previous = source("2026-10-17","2026-11-15",[row("2026-10-18",12),row("2026-11-14",13,1),row("2026-11-15",400,80)]);
const compare=(hist, snapshot=current)=>buildGrowthReview({snapshot,history:hist,now}).observation.comparison;
const wrap = snapshot=>[{snapshot,sourceChecksum:"1".repeat(64)}];

test("compares exact adjacent finalized 28-day periods without brand, overlap, or inferred page totals",()=>{
  const c=compare(wrap(previous));
  assert.deepEqual(c.periods.current,{start:"2026-11-15",end:"2026-12-12"});
  assert.deepEqual(c.periods.previous,{start:"2026-10-18",end:"2026-11-14",sourceChecksum:"1".repeat(64)});
  assert.deepEqual(c.nonBrand.delta,{impressions:15,clicks:2});
  assert.equal(c.pages.find(p=>p.path===path).intentCluster.previous.impressions,25);
  assert.equal(c.pages.find(p=>p.path==="/bedrijfsfeest").landingPage,null);
  assert.equal(c.scope,"disclosed_nonbrand_not_property_totals");
  assert.equal(c.interpretation,"descriptive_not_causal");
});

test("partial, truncated, wrong-property, or incompatible exports are never compared",()=>{
  const short=source("2026-10-23","2026-11-15",previous.evidence);
  assert.equal(compare(wrap(short)),null);
  assert.equal(compare(wrap({...previous,sources:[{...previous.sources[0],rows:25000}]})),null);
  assert.equal(compare(wrap({...previous,sources:[{...previous.sources[0],property:"sc-domain:other.example"}]})),null);
  assert.equal(compare(wrap({...previous,evidence:previous.evidence.map(r=>({...r,collectionVersion:"unknown"}))})),null);
  assert.equal(compare(wrap(source("2026-10-17","2026-11-15",[row("2026-11-13",13)]))),null);
});

test("historical reads are bounded and non-blocking on an unavailable snapshot",async()=>{
  const item=(object,end)=>({snapshotObject:object,snapshotChecksum:"a".repeat(64),measurementPeriod:{endDate:end}});
  const calls=[];
  const results=await boundedGrowthHistory({latest:item("current","2026-12-13"),snapshots:[
    item("too-new","2026-12-10"),item("failed","2026-11-16"),item("read","2026-11-15"),item("not-read","2026-11-14"),
  ],readSnapshot:async x=>{calls.push(x.snapshotObject);if(x.snapshotObject==="failed")throw Error("unavailable");return previous;}});
  assert.deepEqual(calls,["failed","read"]);
  assert.equal(results.length,1);
});
