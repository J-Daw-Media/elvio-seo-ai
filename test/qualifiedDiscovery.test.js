import test from "node:test";
import assert from "node:assert/strict";
import { articlePlanFailures, qualifyDiscovery } from "../src/qualifiedDiscovery.js";
import { selectAutopilotTopics } from "../src/blogTopicSelection.js";
import { researchedBriefs } from "../src/discoveryBriefs.js";
import { loadBundledCreativeStudioRegistry } from "../src/creativeStudioProduction.js";
import { runPublisherPipeline } from "../src/publisherOrchestrator.js";
import { runProductionPublisher } from "../src/productionPublisherJob.js";

const now = new Date("2026-12-03T09:05:00Z");
const gsc = { source:"google_search_console", id:"gsc-corp", keyword:"dj personeelsfeest", landingPage:"https://www.djelvio.nl/bedrijfsfeest", measurementPeriod:{endDate:"2026-11-28"}, metrics:{impressions:18, clicks:0} };
const ga = { source:"ga4", id:"ga-corp", landingPage:"/bedrijfsfeest?ignored=1", measurementPeriod:{endDate:"2026-11-28"}, metrics:{channel:"Organic Search", sessions:2} };
const old = { id:"old", title:"De juiste muziek voor een bedrijfsfeest", slug:"muziek-voor-een-bedrijfsfeest", headings:["Muziek", "Tips voor eventplanners"], body:"Op een bedrijfsfeest volgt er soms een speech. Daarna draait de DJ muziek." };
const assets = loadBundledCreativeStudioRegistry();
const fixture = { evidence:[gsc,gsc,ga], existingContent:[old], assets, sourceFingerprint:"live-fixture", evaluatedAt:now.toISOString(), inventoryComplete:true };
const corporate = records => records.find(x => x.opportunityType === "new_article" && x.category === "corporate");

test("distinct narrow planning intent survives generic neighbouring content and adds no invented exact demand", () => {
  const found = qualifyDiscovery(fixture);
  const brief = corporate(found);
  assert.equal(brief.state, "eligible_for_generation");
  assert.equal(brief.firstPartyImpressions, 18);
  assert.equal(brief.relatedQueries[0].scope, "related_service_not_exact_article_demand");
  assert.equal(brief.adjacentPages[0].strength, "adjacent");
  assert.equal(brief.approvedImagery[0], "pexels-17722679-v1");
  const commercial = found.find(r => r.opportunityType === "commercial_landing_page");
  assert.equal(commercial.organicSessions, 2);
  assert.equal(commercial.state, "existing_page_optimization_recommended");
  assert.equal(commercial.optimizationAuthorization, "routine_with_production_guards");
  assert.equal(selectAutopilotTopics({opportunities:[commercial],now}).selected.length,0);
  assert.equal(selectAutopilotTopics({opportunities:found, now}).selected.length, 1);
});

test("existing same-intent how-to content holds the new article regardless of its different title words", () => {
  const competing = {...old, headings:["De overdracht tijdens het draaiboek", "Muziek"], body:"Bedrijfsfeest: test de microfoon tijdens de soundcheck en spreek af wie het sein voor de speech geeft."};
  const brief = corporate(qualifyDiscovery({...fixture, existingContent:[competing]}));
  assert.equal(brief.state, "existing_page_optimization_recommended");
  assert.equal(brief.existingContentOverlap.id, "old");
});

test("independent reviewed sources qualify without a query and do not invent demand from unrelated or stale data", () => {
  for (const patch of [
    {evidence:[]},
    {evidence:[{...gsc,source:"google_ads_read_only"},ga]},
    {evidence:[{...gsc,measurementPeriod:{endDate:"2026-09-01"}},ga]},
    {evidence:[{...gsc,measurementPeriod:{endDate:"2026-12-20"}},ga]},
    {evidence:[{...gsc,landingPage:"https://example.com/bedrijfsfeest"},ga]},
    {evidence:[{...gsc,keyword:"muziek"},ga]},
  ]) {
    const brief = corporate(qualifyDiscovery({...fixture,...patch}));
    assert.equal(brief.state, "eligible_for_generation");
    assert.deepEqual(brief.relatedQueries, []);
    assert.equal(brief.firstPartyImpressions, 0);
    assert.equal(selectAutopilotTopics({opportunities:[brief],now}).exploratorySelected,1);
  }
});

test("expired research, same-owner evidence, incomplete inventory and wrong imagery cannot qualify", () => {
  for (const patch of [
    {briefs:[{...researchedBriefs[0],reviewedAt:"2026-09-01"}]},
    {briefs:[{...researchedBriefs[0],sources:Array(2).fill(researchedBriefs[0].sources[0])}]},
    {inventoryComplete:false},
    {assets:assets.filter(a=>!a.tags.includes("microphone"))},
  ]) {
    assert.notEqual(corporate(qualifyDiscovery({...fixture,...patch})).state, "eligible_for_generation");
  }
});

test("a missing or changed trial topic cannot fall through to generation or publish", async () => {
  const off = await runProductionPublisher({ now, env:{ BLOG_AUTOPILOT_MODE:"monitored_trial", BLOG_AUTOPILOT_KILL_SWITCH:"false", BLOG_AUTOPILOT_TRIAL_SLOT_KEY:"2026-12:day-03" }, tokenProvider:()=>assert.fail("unbound trial must do no I/O") });
  assert.equal(off.reason,"unarmed_or_outside_exact_trial_slot");
  const result = await runPublisherPipeline({ ...fixture, now, discoveryInventoryComplete:true, mode:"monitored_trial", killSwitch:false,
    trialArticleId:"seo-article:unexpected", generate:()=>assert.fail("trial cannot substitute another topic"),
    publish:()=>assert.fail("trial cannot publish another topic")
  });
  assert.equal(result.reason,"trial_candidate_changed");
  assert.equal(result.writesToWix,0);
});

test("a generated generic corporate playlist is not the researched handoff checklist", () => {
  const brief = corporate(qualifyDiscovery(fixture));
  const rejected = articlePlanFailures({title:"Muziek voor een bedrijfsfeest",sections:[{heading:"Kies een sfeer",paragraphs:["Draai popmuziek na de speech."]}]},brief);
  assert.ok(rejected.includes("editorial_role_ownership_unclear") && rejected.includes("editorial_action_missing_microphone_check"));
  const article = {title:"Wanneer neemt de DJ het over na de bedrijfstoespraak?",intro:["Op een personeelsfeest wil je de overgang vooraf plannen."],practicalChecklistStructured:true,sections:[{heading:"Van spreker naar dansmuziek",
    paragraphs:["De eventmanager loopt het programma door met de zaaltechnicus en de DJ."],
    bullets:["Laat de zaaltechnicus de microfoon testen vanaf de plek van de spreker.","Spreek een knik als afgesproken cue af; na het applaus start de DJ de muziek.","Bespreek met HR wie het moment begeleidt."]}]};
  assert.deepEqual(articlePlanFailures(article,brief), []);
});
