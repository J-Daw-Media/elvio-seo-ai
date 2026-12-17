import test from "node:test";
import assert from "node:assert/strict";
import {buildGrowthReview, commercialPages, hasObservationWindow} from "../src/soroGrowth.js";
import {beginStaticMetadata, confirmStaticMetadata, liveWixProof, prepareStaticMetadata, readWixPublicMetadata, runSlotMetadata, wixStaticMetadataClient} from "../src/wixStaticGrowth.js";
import {runProductionPublisher} from "../src/productionPublisherJob.js";

const now=new Date("2026-12-17T09:00:00Z");
const page=commercialPages[0];
const url="https://www.djelvio.nl"+page.path;
const title={type:"title",children:"Een bestaande titel"};
const desc={type:"meta",props:{name:"description",content:"Een bestaande omschrijving"}};
const ld={type:"script",props:{type:"application/ld+json"},children:'{"@type":"Article"}'};
const canon={type:"link",props:{rel:"canonical",href:url}};
const og={type:"meta",props:{property:"og:image",content:"https://static.wixstatic.com/example.png"}};
const all=[title,desc,canon,ld,og];
const item={itemType:"STATIC_PAGE",itemId:page.id,hostPageId:page.id,tags:[title,desc,ld],resolvedTags:all.map(tag=>({tag}))};
const proof=liveWixProof({url,tags:all,quotePath:"/contact",observation:now.toISOString()});
const row=(q,id,day="2026-12-12",path=page.path)=>({source:"google_search_console",id,keyword:q,landingPage:"https://www.djelvio.nl"+path,metrics:{keys:[q,path,day,"MOBILE","nld"],impressions:25,clicks:0}});
const snapshot={measurementPeriod:{startDate:"2026-11-15",endDate:"2026-12-13"},sources:[{source:"google_search_console",status:"available"}],
 evidence:[row("wat kost een dj","1"),row("wat kost een dj","2"),row("wat kost een dj","3","2026-10-01"),row("dj elvio","4"),
 row("dj 0612345678","5"),row("geluidsinstallatie bruiloft","6","2026-12-12","/bruiloftsfeest"),row("dj personeel test","7","2026-12-20")]};
const baseline={path:page.path,impressions:25,clicks:0,support:"stored_finalized_search_console_disclosed_rows"};

function memory(){
  const m=new Map();
  return {async get(c,id){return m.get(c+"|"+id);},async create(c,id,data){const key=c+"|"+id;
    if(m.has(key))return {created:false,value:m.get(key)};
    m.set(key,structuredClone(data));return {created:true,value:data};}};
}
test("growth uses dated, deduplicated and privacy-filtered disclosed evidence without inventing comparison or attribution",()=>{
  const r=buildGrowthReview({snapshot,now});
  assert.equal(r.pages[0].baseline.impressions,25);
  assert.equal(r.observation.metrics.impressions,50);
  assert.equal(r.pages[0].state,"metadata_candidate");
  assert.equal(r.researchLeads[0].state,"research_pending");
  assert.equal(r.observation.attribution,null);
  assert.equal(r.observation.generativeAi,null);
  assert.equal(r.observation.comparison,null);
  const no=buildGrowthReview({snapshot:{...snapshot,sources:[]},now});
  assert.equal(no.observation.metrics,null);
});
test("a material-change window is 28 days, and future or invalid history cannot clear it",()=>{
  assert.equal(hasObservationWindow({lastChangeAt:"2026-11-20T09:00:00Z",now}),false);
  assert.equal(hasObservationWindow({lastChangeAt:"2026-11-19T09:00:00Z",now}),true);
  assert.equal(hasObservationWindow({lastChangeAt:"2026-12-19T09:00:00Z",now}),false);
  assert.equal(hasObservationWindow({lastChangeAt:"garbage",now}),false);
});
test("static plan changes only allowlisted title/description and preserves every other tag",()=>{
  const p=prepareStaticMetadata({id:page.id,live:proof,item,now});
  assert.equal(p.state,"ready");
  assert.deepEqual(p.afterTags[2],ld);
  assert.deepEqual(p.before.tags,item.tags);
  assert.equal(p.afterTags[0].children,page.title);
  assert.throws(()=>prepareStaticMetadata({id:"sed5y",live:proof,item,now}),/TARGET_NOT_AUTHORIZED/);
  assert.throws(()=>prepareStaticMetadata({id:page.id,live:{...proof,description:"other draft"},item,now}),/DRAFT_LIVE_MISMATCH/);
  assert.throws(()=>prepareStaticMetadata({id:page.id,live:{...proof,schemas:[]},item,now}),/DRAFT_LIVE_MISMATCH/);
  assert.throws(()=>prepareStaticMetadata({id:page.id,live:{...proof,critical:[]},item,now}),/DRAFT_LIVE_MISMATCH/);
  assert.throws(()=>prepareStaticMetadata({id:page.id,live:{...proof,observation:"2026-12-17T08:30:00Z"},item,now}),/STALE/);
});
test("static API issues a single item PATCH and never a site publish",async()=>{
  const p=prepareStaticMetadata({id:page.id,live:proof,item,now});
  const client=wixStaticMetadataClient({credential:"synthetic",fetchImpl:async(u,opts)=>{
    assert.match(u,/\/item-seo-tags\/STATIC_PAGE\/p3zue$/); assert.equal(opts.method,"PATCH");
    const data=JSON.parse(opts.body);
    assert.deepEqual(data,{itemSeoTags:{tags:p.afterTags},fieldMask:"tags",publish:true});
    return Response.json({itemSeoTags:{...item,tags:p.afterTags}});
  }});
  await client.write(p);
});
test("uncertain changes are durable, quarantined and are not replayed",async()=>{
  let calls=0;
  const client={get:async()=>item,write:async()=>{calls++;throw new Error("transport timeout");}};
  const store=memory();
  const input={id:page.id,live:proof,client,store,now,baseline,allowWrite:true};
  const first=await beginStaticMetadata(input);
  const replay=await beginStaticMetadata(input);
  assert.equal(first.state,"held_no_retry");
  assert.equal(replay.state,"existing_attempt_reconcile_only");
  assert.equal(calls,1);
});
test("no write in dry-run or killed mode, and public verification requires protected tags and route parity",async()=>{
  const client={get:async()=>item,write:async()=>assert.fail("no write allowed")};
  assert.equal((await beginStaticMetadata({id:page.id,live:proof,client,now})).state,"preflight_only");
  assert.equal((await runSlotMetadata({enabled:true,killSwitch:true})).state,"observation_only");
  let liveItem=item;
  const store=memory();
  const fake={get:async()=>liveItem,write:async plan=>{liveItem={...item,tags:plan.afterTags};}};
  const r=await beginStaticMetadata({id:page.id,live:proof,client:fake,store,now,baseline,allowWrite:true});
  const verify={attemptId:r.attemptId,client:fake,store,now,live:{...proof,title:page.title,description:page.description}};
  assert.equal((await confirmStaticMetadata(verify)).state,"publicly_verified");
  assert.equal((await confirmStaticMetadata({...verify,live:{...verify.live,quotePath:null}})).state,"held_public_verification_failed");
});
test("public reader refuses access challenges, missing quotation links and redirects",async()=>{
  const html='<html><head><title>Een bestaande titel</title><link rel="canonical" href="'+url+'"><meta name="description" content="Een bestaande omschrijving"><meta property="og:image" content="https://static.wixstatic.com/example.png"><script type="application/ld+json">{"@type":"Article"}</script></head><body><a href="/contact">Offerte</a></body></html>';
  assert.deepEqual(await readWixPublicMetadata(page.path,{fetchImpl:async()=>new Response(html,{headers:{"content-type":"text/html"}}),now:()=>now}),proof);
  await assert.rejects(readWixPublicMetadata(page.path,{fetchImpl:async()=>new Response("",{status:403})}),/PUBLIC_FETCH_HELD/);
  await assert.rejects(readWixPublicMetadata(page.path,{fetchImpl:async()=>new Response(html.replace('href="/contact"',""),
    {headers:{"content-type":"text/html"}})}),/PROOF_INCOMPLETE/);
});
test("an off-slot full invocation does not even reach the token provider",async()=>{
  const r=await runProductionPublisher({env:{BLOG_AUTOPILOT_MODE:"full",BLOG_AUTOPILOT_KILL_SWITCH:"false"},now,tokenProvider:()=>assert.fail("unexpected I/O")});
  assert.equal(r.reason,"outside_authorized_slot");
});
