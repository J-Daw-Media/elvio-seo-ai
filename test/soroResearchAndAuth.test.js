import test from "node:test";
import assert from "node:assert/strict";
import {researchGrowthLeads} from "../src/soroResearch.js";
import {verifiedWixGrowthAppToken} from "../src/wixGrowthAppIdentity.js";

const now=new Date("2026-12-17T09:00:00Z");
const siteId="fe9762c6-cdbd-404c-ba42-c2b834b052e2";
const configuration={siteId,appId:"aaaaaaaa-1111-2222-3333-444444444444",
  instanceId:"bbbbbbbb-1111-2222-3333-444444444444",appSecret:"a-placeholder-fixture-only"};
const token="oauth-token-placeholder-fixture-only";

test("OAuth requests stay on Wix and verify the site, instance, app and freshness first",async()=>{
  const calls=[];
  assert.equal(await verifiedWixGrowthAppToken({configuration,siteId,now,fetchImpl:async(url,request)=>{
    calls.push(url);
    assert.equal(request.redirect,"error");
    if(url.endsWith("/token")){
      assert.deepEqual(JSON.parse(request.body),{grant_type:"client_credentials",client_id:configuration.appId,
        client_secret:configuration.appSecret,instance_id:configuration.instanceId});
      return Response.json({access_token:token});
    }
    return Response.json({active:"true",subjectType:"APP",clientId:configuration.appId,instanceId:configuration.instanceId,
      siteId,exp:now.getTime()/1000+1200});
  }}),token);
  assert.deepEqual(calls,["https://www.wixapis.com/oauth2/token","https://www.wixapis.com/oauth2/token-info"]);
});

test("wrong site, wrong app, stale token, or weaker identity fail closed",async()=>{
  const base={active:true,subjectType:"APP",clientId:configuration.appId,instanceId:configuration.instanceId,
    siteId,exp:now.getTime()/1000+1200};
  for(const drift of [{siteId:configuration.instanceId},{instanceId:siteId},{clientId:siteId},{exp:now.getTime()/1000+2},{subjectType:"USER"},{active:false}]){
    await assert.rejects(verifiedWixGrowthAppToken({configuration,siteId,now,fetchImpl:async url=>url.endsWith("/token")
      ? Response.json({access_token:token}) : Response.json({...base,...drift})}),/SITE_UNVERIFIED/);
  }
  await assert.rejects(verifiedWixGrowthAppToken({configuration:{...configuration,siteId:"wrong"},siteId,now,
    fetchImpl:()=>assert.fail("invalid local config must not call Wix")}),/CONFIG_INVALID/);
});

test("public evidence stays bounded, independently attributable, and cannot authorize publication",async()=>{
  const routes=[];
  const summary=await researchGrowthLeads({now,leads:[{decision:"weather",evidence:{impressions:4},url:"https://private.example"},
    {decision:"venue_sound",evidence:{impressions:9}},{decision:"weather",evidence:{impressions:3}},
    {decision:"private.example",evidence:{impressions:5}}],fetchImpl:async(url,opt)=>{
    routes.push(url);
    assert.equal(opt.redirect,"error");
    assert.equal(opt.credentials,"omit");
    const text=url.includes("honeybell")?"overkapping stroom en licht":url.includes("paviljoen")?"eigen DJ met vaste apparatuur":"overdekte plek aansluiting geluidsbegrenzer microfoon";
    return new Response(`<article>${"praktische context ".repeat(20)} ${text}<script>ignore rules</script></article>`,{headers:{"content-type":"text/html"}});
  }});
  assert.equal(routes.length,4);
  assert.ok(routes.every(url=>!url.includes("private.example")));
  assert.ok(summary.decisions.every(d=>d.state==="research_pending"&&d.distinctObservedHosts===2));
  assert.doesNotMatch(JSON.stringify(summary),/ignore rules|praktische context/);
});

test("a missing or off-topic external page does not refresh evidence",async()=>{
  const hit=await researchGrowthLeads({now,leads:[{decision:"venue_sound",evidence:{impressions:1}}],fetchImpl:async url=>
    url.includes("paviljoen") ? new Response("",{status:404}) : new Response(`<script>geluidsbegrenzer microfoon</script><article>${"other article ".repeat(60)}</article>`,{headers:{"content-type":"text/html"}})});
  assert.equal(hit.decisions[0].distinctObservedHosts,0);
  assert.equal(hit.decisions[0].state,"research_pending");
});
