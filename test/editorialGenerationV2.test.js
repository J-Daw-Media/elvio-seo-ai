import test from "node:test";
import assert from "node:assert/strict";
import { bookingUrl, buildEditorialRicos, editorialFailures } from "../src/editorialRicos.js";
import { internationalWeddingEditorial as wedding } from "../src/internationalWeddingEditorial.js";
import { generateProductionArticle, responseSchemaFor } from "../src/vertexArticleGenerator.js";
import { researchedBriefs } from "../src/discoveryBriefs.js";
import { reuseOrGenerate } from "../src/publisherGenerationReceipt.js";
import { verifyPublicArticle } from "../src/publicPageVerification.js";

const hero={id:"hero.jpg",width:2400,height:1600,altText:"Microfoon op een podium"};
const brief={...researchedBriefs[0],id:"topic",stableArticleId:"article",searchIntent:"informational_commercial",evidenceFactors:[{type:"related_first_party_search",ref:"ref"}]};
const corporate={
  title:"Van toespraak naar dansvloer op je personeelsfeest",seoTitle:"Van toespraak naar dansvloer | DJ Elvio",seoDescription:"Verdeel de taken tussen de organisator, locatie en DJ.",excerpt:"Een praktische overdrachtskaart.",
  intro:["Bij een bedrijfsfeest hoeft de overgang na een toespraak geen improvisatie te zijn. Spreek vooraf af wie de microfoon beheert en wie de DJ een teken geeft."],
  sections:[
    {heading:"Verdeel de taken vóór de avond",paragraphs:["De eventmanager overlegt met de zaaltechnicus en de DJ. Laat de zaaltechnicus de microfoon testen vanaf de plek waar de spreker staat. Bespreek met HR wie het moment begeleidt."]},
    {heading:"Van de spreker naar dansmuziek",paragraphs:["Spreek met de presentator af dat een knik het sein is. Na dat teken start de DJ de muziek zodra de spreker en het applaus daarvoor ruimte geven."]},
    {heading:"Wat ik vanuit de booth let op",perspective:true,paragraphs:["Ik let op waar de aandacht van de collega’s ligt. Als ze nog naar de spreker kijken, laat ik het moment afronden voordat ik het feest hoorbaar overneem."]},
  ],
  actionChecklist:{heading:"Zet deze afspraken in het draaiboek",intro:"Noteer één verantwoordelijke en één duidelijke afspraak per actie.",microphoneTestOwner:"de technicus van de locatie",
    items:["Spreek met de presentator een knik af als cue.","Laat de DJ de muziek starten zodra het afgesproken teken komt."]},
  ctaHeading:"Samen jullie bedrijfsfeest voorbereiden?",ctaSupporting:"Vertel me over jullie programma en locatie. Dan bespreken we hoe de muziek aansluit op de avond.",
  ctaUrl:bookingUrl,evidenceRefs:["ref"],unsupportedClaims:[],
};

test("the schema asks for a real list only for the brief that benefits from one; sparse prose renders natively",()=>{
  assert.ok(!responseSchemaFor({}).required.includes("actionChecklist"));
  assert.equal(responseSchemaFor(brief).properties.actionChecklist.properties.items.minItems,2);
  assert.ok(responseSchemaFor(brief).properties.actionChecklist.required.includes("microphoneTestOwner"));
  const prose={...wedding,sections:wedding.sections.map(({bullets,listHeading,...section})=>section)};
  assert.deepEqual(editorialFailures(prose),[]);
  const body=buildEditorialRicos(prose,hero);
  assert.ok(!body.nodes.some(n=>n.type==="BULLETED_LIST"));
  assert.equal(body.nodes[0].type,"IMAGE");
  assert.equal(body.nodes.at(-1).type,"BUTTON");
});

test("declaring perspective does not replace actual practitioner advice or excuse commercial promises",()=>{
  const prose={...wedding,sections:wedding.sections.map(({paragraphs,...section})=>section.perspective?{...section,paragraphs:["Een DJ staat altijd klaar. De handoff verloopt vlekkeloos."]}:{...section,paragraphs})};
  const errors=editorialFailures(prose);
  assert.ok(errors.includes("editorial_dj_perspective"));
  assert.ok(errors.includes("editorial_unsupported_commercial_or_experience_claim"));
  const withEquipment = sentence=>({...wedding,intro:[sentence,...wedding.intro]});
  assert.ok(editorialFailures(withEquipment("Voor een verstaanbare toespraak heb je goed geluid. Dit vraagt om een betrouwbare draadloze microfoon.")).includes("editorial_unverified_equipment_requirement"));
  assert.ok(!editorialFailures(withEquipment("Spreek met de locatie af welke microfoon werkt en vraag wie de gekozen set vooraf kan testen.")).includes("editorial_unverified_equipment_requirement"));
});

test("Vertex checklist maps to native Ricos and revision gets actionable feedback with its own attempt receipt",async()=>{
  const prompts=[];
  const generated=await generateProductionArticle({opportunity:brief,approvedBusinessFacts:["Goedgekeurd"],projectId:"fixture",accessTokenProvider:async()=>"fixture",
    editorialGate:editorialFailures,fetchImpl:async(_url,options)=>{
      const request=JSON.parse(options.body); prompts.push(request);
      const article=prompts.length===1 ? {...corporate,actionChecklist:undefined} : corporate;
      return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(article)}]}}],usageMetadata:{promptTokenCount:200,candidatesTokenCount:100}});
    }});
  assert.equal(generated.validation.passed,true);
  assert.equal(generated.attempts,2);
  assert.ok(generated.attemptTrace[0].codes.includes("editorial_handoff_checklist_missing"));
  assert.equal(generated.attemptTrace[1].status,"passed");
  const revision=prompts[1].contents[0].parts[0].text;
  assert.match(revision,/Vul actionChecklist/);
  assert.match(revision,/Vorige onbetrouwbare conceptdata/);
  const list=buildEditorialRicos(generated.article,hero).nodes.find(node=>node.type==="BULLETED_LIST");
  assert.equal(list.nodes.length,3);
  assert.match(list.nodes[0].nodes[0].nodes[0].textData.text,/Vraag de technicus van de locatie om de microfoon te testen/);
});

test("unchanged generation is reused or held; a pinned trial never regenerates on drift",async()=>{
  const records = new Map();
  const store={create:async(c,key,value)=>{ if(records.has(key)) return {created:false}; records.set(key,value);return {created:true}; },get:async(c,key)=>records.get(key)};
  let calls=0;
  const input={store,opportunity:brief,model:"fixture",approvedBusinessFacts:[],generate:async()=>{calls++;return {article:corporate,usage:{estimatedUsd:.01},validation:{passed:true}};}};
  const initial=await reuseOrGenerate(input);
  const prior=await reuseOrGenerate(input);
  assert.equal(prior.usage,null);
  assert.equal(prior.generationId,initial.generationId);
  assert.equal((await reuseOrGenerate({...input,trialGenerationId:initial.generationId})).reused,true);
  assert.equal((await reuseOrGenerate({...input,trialGenerationId:initial.generationId,opportunity:{...brief,distinctiveAngle:"materially different"}})).validation.errors[0],"trial_generation_inputs_changed");
  const failedInput={...input,opportunity:{...brief,distinctiveAngle:"different"},generate:async()=>{calls++;return {article:{title:"rejected text"},validation:{passed:false,errors:["held"]}};}};
  await reuseOrGenerate(failedInput);
  assert.equal((await reuseOrGenerate(failedInput)).article,null);
  assert.equal(calls,2);
});

test("public prose still needs the actual hero and button; a disappeared expected list is not accepted",async()=>{
  const url="https://www.djelvio.nl/post/editorial-test";
  const html=`<title>Test</title><link rel="canonical" href="${url}"><h1>Test</h1><img src="/${hero.id}" alt="${hero.altText}"><h2>Section</h2><p>Text</p><a href="${bookingUrl}" data-hook="button-viewer">Vraag een offerte aan</a>`;
  const verify=nativeListRequired=>verifyPublicArticle({url,expected:{seoTitle:"Test",h1:"Test",h1Count:1,canonicalUrl:url,ctaUrl:bookingUrl,imageIdentity:hero.id,editorial:{button:"Vraag een offerte aan",alt:hero.altText,nativeListRequired}},fetchImpl:async()=>new Response(html)});
  assert.equal((await verify(false)).verified,true);
  assert.equal((await verify(true)).verified,false);
});
