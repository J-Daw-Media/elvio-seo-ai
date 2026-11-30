import assert from 'node:assert/strict';
import test from 'node:test';
import { assertEditorialRoundTrip, bookingUrl, buildEditorialRicos, editorialFailures } from '../src/editorialRicos.js';
import { internationalWeddingEditorial as article } from '../src/internationalWeddingEditorial.js';
import { generateArticle } from '../src/autopilotGeneration.js';
import { runProductionPublisher, trialSlotAllowed } from '../src/productionPublisherJob.js';
import { verifyPublicArticle } from '../src/publicPageVerification.js';

const hero={id:'wix-hero.jpg',width:2650,height:1769,altText:'Close-up van een DJ-mengpaneel'};
test('editorial compiler produces visible hero, actual lists, hierarchical bold headings and a native booking button',()=>{
  assert.deepEqual(editorialFailures(article),[]);
  const body=buildEditorialRicos(article,hero);
  assert.equal(body.nodes[0].type,'IMAGE');
  assert.equal(body.nodes[0].imageData.altText,hero.altText);
  assert.equal(body.nodes.filter(n=>n.type==='BULLETED_LIST').length,2);
  assert.ok(body.nodes.filter(n=>n.type==='HEADING').every(n=>[2,3].includes(n.headingData.level) && n.nodes[0].textData.decorations[0].type==='BOLD'));
  assert.equal(body.nodes.at(-1).buttonData.styles.backgroundColor,'#E62214');
  assert.equal(body.nodes.at(-1).buttonData.link.url,'/contact');
  assertEditorialRoundTrip(structuredClone(body),body);
  const lostList=structuredClone(body); lostList.nodes.find(n=>n.type==='BULLETED_LIST').nodes.pop();
  assert.throws(()=>assertEditorialRoundTrip(lostList,body),/ROUNDTRIP_MISMATCH/);
  assert.throws(()=>buildEditorialRicos(article,{...hero,altText:''}),/HERO_INVALID/);
});

test('generation is held after exactly two editorial failures with costs from both attempts',async()=>{
  const events=[];
  const result=await generateArticle({opportunity:{id:'topic',evidence:{id:'ref'}},model:'fixture',extraValidation:editorialFailures,client:async req=>{
    events.push(req.rejectionCodes);
    return {article:{...article,title:'Test',h1:'Test',seoTitle:'Test',seoDescription:'Test',excerpt:'Test',evidenceRefs:['ref'],ctaUrl:bookingUrl,intro:['Te kort.'],ctaSupporting:'Boek vanaf 300 euro en dan is jullie feest gegarandeerd altijd perfect.'}, usage:{inputTokens:10,outputTokens:20,estimatedUsd:.001}};
  }});
  assert.equal(result.held,true); assert.equal(result.attempts,2);
  assert.ok(events[1].includes('editorial_unsupported_commercial_or_experience_claim'));
  assert.equal(result.usage.estimatedUsd,.002);
});

test('a stale annual scheduler and off-slot requests cannot call the publisher runtime',async()=>{
  const time=new Date('2026-12-03T09:00:00Z');
  assert.equal(trialSlotAllowed('2026-12:day-03',time),true);
  assert.equal(trialSlotAllowed('2026-12:day-03',new Date('2027-12-03T09:00:00Z')),false);
  assert.equal(trialSlotAllowed('2026-12:day-03',new Date('2026-12-03T09:30:00Z')),false);
  const r=await runProductionPublisher({env:{BLOG_AUTOPILOT_MODE:'monitored_trial',BLOG_AUTOPILOT_KILL_SWITCH:'false'},now:time,tokenProvider:()=>assert.fail('stale scheduler must not reach I/O')});
  assert.equal(r.writesToWix,0);
});

test('actual inline hero and booking control are required, not metadata or the site header',async()=>{
  const url='https://www.djelvio.nl/post/editorial-test';
  const expected={seoTitle:'Fixture',h1:'Fixture',h1Count:1,canonicalUrl:url,ctaUrl:bookingUrl,imageIdentity:hero.id,editorial:{button:'Vraag een offerte aan',alt:hero.altText}};
  const head=`<head><title>Fixture</title><link rel="canonical" href="${url}"><meta property="og:image" content="${hero.id}"></head><a href="${bookingUrl}">Boek Nu</a><h1>Fixture</h1>`;
  const articleHtml=`<img src="https://static.wixstatic.com/media/${hero.id}" alt="${hero.altText}"><p>intro</p><h2>Checklist</h2><ul><li>Advies</li></ul><a href="${bookingUrl}" data-hook="button-viewer button-viewer-id"><div>Vraag een offerte aan</div></a>`;
  const check=html=>verifyPublicArticle({url,expected,fetchImpl:async()=>new Response(html)});
  assert.equal((await check(head+articleHtml)).verified,true);
  assert.equal((await check(head+articleHtml.replace(/<img[^>]+>/,''))).verified,false);
  assert.equal((await check(head+articleHtml.replace('button-viewer','generic-link'))).verified,false);
});
