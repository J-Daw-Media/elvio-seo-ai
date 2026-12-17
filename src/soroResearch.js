import {sha256} from "./identity.js";

// Exact public routes only; never fetch URLs emitted by a query or a model.
// Match two specific facts, not just HTTP success. Remote copy is never passed
// to generation, stored, or rendered in a dashboard.
const catalogue = Object.freeze({
  venue_sound: [
    {url:"https://paviljoenpuur.nl/veel-gestelde-vragen-trouwen-in-een-kas/", anchors:[/eigen dj/i,/vaste apparatuur|geluidsapparatuur|microfoons/i]},
    {url:"https://www.trouweninnederland.nl/geluid-en-stroom-op-je-trouwlocatie-vraag-dit-vooraf", anchors:[/geluidsbegrenzer/i,/microfoon/i]},
  ],
  weather: [
    {url:"https://www.trouweninnederland.nl/geluid-en-stroom-op-je-trouwlocatie-vraag-dit-vooraf", anchors:[/overdekte plek/i,/aansluiting/i]},
    {url:"https://www.honeybell.nl/inspiratie/trouwlocatie-buiten", anchors:[/overdekt alternatief|overkapping/i,/stroom en licht/i]},
  ],
});

async function lookUp(source, fetchImpl) {
  const {url, anchors} = source;
  const response = await fetchImpl(url,{method:"GET",redirect:"error",credentials:"omit",headers:{accept:"text/html"},signal:AbortSignal.timeout(4500)});
  if (!response.ok || (response.url && response.url!==url) ||
      !response.headers.get("content-type")?.includes("text/html") || !response.body) return {url,state:"unavailable"};
  const reader = response.body.getReader(), chunks=[];
  let bytes=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      bytes+=value.byteLength;
      if (bytes>800_000) return {url,state:"unavailable"};
      chunks.push(value);
    }
  } finally {await reader.cancel().catch(()=>{});}
  const text=Buffer.concat(chunks).toString("utf8").replace(/<(?:script|style|template|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|template|noscript)\s*>/gi," ")
    .replace(/<[^>]*>/g," ").replace(/\s+/g," ");
  if (text.length<200 || !anchors.every(anchor=>anchor.test(text))) return {url,state:"specific_evidence_unverified"};
  return {url,state:"specific_evidence_observed",digest:sha256(text)};
}

export async function researchGrowthLeads({leads=[],fetchImpl=fetch,now=new Date()}={}) {
  const result=[];
  const decisions=[...new Set(leads.filter(l=>l.evidence?.impressions>0 && Object.hasOwn(catalogue,l.decision)).map(l=>l.decision))].slice(0,2);
  const cache=new Map();
  for (const decision of decisions) {
    const sources=await Promise.all(catalogue[decision].map(source=>{
      // The same source can have different anchors for different decisions.
      const key=`${decision}:${source.url}`;
      if (!cache.has(key)) cache.set(key,lookUp(source,fetchImpl).catch(()=>({url:source.url,state:"unavailable"})));
      return cache.get(key);
    }));
    const observed = sources.filter(s=>s.state==="specific_evidence_observed");
    result.push({decision,observedAt:now.toISOString(),sources,
      distinctObservedHosts:Math.min(new Set(observed.map(s=>s.digest)).size,
        new Set(observed.map(s=>new URL(s.url).hostname.replace(/^www\./,""))).size),
      state:"research_pending",
      limitations:"External sources support planning questions, not query demand, factual business claims, or publication authorization."});
  }
  return {boundedTo:4,requests:cache.size,decisions:result};
}
