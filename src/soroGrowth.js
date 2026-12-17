import { sha256 } from "./identity.js";

export const SITE_ORIGIN = "https://www.djelvio.nl";
export const GROWTH_POLICY = "soro-autonomous-organic-growth-v2";
export const HOURS_28_DAYS = 28 * 24;
export const commercialPages = Object.freeze([
  { id:"p3zue", path:"/wat-kost-een-dj-per-uur", priority:5, terms:["wat kost een dj","dj prijs per uur","prijs dj","dj huren prijs"],
    title:"Wat kost een DJ? Prijsopbouw en wat is inbegrepen | DJ Elvio",
    description:"Wat bepaalt de prijs van een DJ? Lees wat een complete drive-in omvat en waarom locatie, speeltijd en voorbereiding meewegen in je offerte.",
    rationale:"Answer pricing intent without setting a price or promising DJ-only." },
  { id:"gexm1", path:"/bedrijfsfeest", priority:4, terms:["dj personeelsfeest","dj zakelijk evenement","bedrijfsfeest muziek","bedrijfsfeest met dj"],
    title:"DJ voor bedrijfsfeest of personeelsfeest | DJ Elvio",
    description:"Van borrel en speeches naar de dansvloer: Allround DJ Elvio stemt muziek, geluid en licht af op jullie programma en locatie. Vraag een offerte aan.",
    rationale:"Clarify the corporate service and remove the unverified DJ-only claim." },
  { id:"sgjnt", path:"/bruiloftsfeest", priority:4, terms:["dj huwelijksfeest","dj huren bruiloft","all-in trouwfeest dj pakket","bruiloft dj"],
    title:"Bruiloft DJ huren met geluid en licht | Allround DJ Elvio",
    description:"Stem de muziek voor jullie bruiloft af op de gasten, locatie en belangrijke momenten. Ontdek de complete drive-in en vraag een offerte aan.",
    rationale:"Align wedding intent with the verified standard service." },
  { id:"wr57u", path:"/dj-huren-nederland", priority:3, terms:["dj huren amsterdam","dj huren","mobiele dj amsterdam","allround dj amsterdam"],
    title:"DJ huren in Amsterdam en heel Nederland | DJ Elvio",
    description:"Allround DJ Elvio verzorgt bruiloften, bedrijfsfeesten en privéfeesten vanuit Amsterdam. Bekijk de mogelijkheden met professioneel geluid en licht.",
    rationale:"Keep one commercial hire destination for Amsterdam and national demand." },
  { id:"oxly2", path:"/verjaardagsfeest", priority:3, terms:["dj 40e verjaardag","dj verjaardag","dj voor verjaardagsfeest","prijs dj verjaardagsfeest","verjaardag dj"],
    title:"DJ voor verjaardag of privéfeest huren | DJ Elvio",
    description:"Vier je verjaardag of privéfeest met muziek afgestemd op je gasten, professioneel geluid en licht. Vraag een offerte voor jouw feest aan.",
    rationale:"Explain the existing private-event offer; do not make a competing age-specific page." },
].map(p=>Object.freeze({...p,terms:Object.freeze(p.terms)})));

const DAY = 86_400_000;
const normalize = (s) => String(s || "").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const brand = /\b(?:elvio|j daw media|jdawmedia|djelvio)\b/;
const dateOnly = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0,10) === s ? s : null;
const addDays = (date, n) => new Date(Date.parse(date) + DAY*n).toISOString().slice(0,10);
const localDate = (now) => new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Amsterdam",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);

function localPath(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && ["djelvio.nl","www.djelvio.nl"].includes(url.hostname) && !url.username && !url.password) return decodeURIComponent(url.pathname).replace(/\/$/,"") || "/";
  } catch { /* malformed or off-site evidence is not used */ }
  return null;
}

function cleanQuery(value) {
  if (typeof value !== "string" || value.length > 130 || /[@<>]|https?:|(?:\d[ \-().]*){7}/i.test(value)) return null;
  const q = normalize(value);
  return q.length >= 3 && q.split(" ").length <= 14 ? q : null;
}

export function usableGrowthRows(snapshot, now = new Date(), maximumAgeDays = 61) {
  const provider = snapshot?.sources?.find(s => s.source === "google_search_console");
  if (provider?.status !== "available") return [];
  const today = localDate(now);
  const seen = new Set();
  const rows = [];
  for (const row of snapshot.evidence || []) {
    if (row.source !== "google_search_console" || !row.id || seen.has(row.id)) continue;
    const keys = row.metrics?.keys || [];
    const date = dateOnly(keys[2]);
    const q = cleanQuery(row.keyword);
    const path = localPath(row.landingPage);
    const impressions = Number(row.metrics?.impressions);
    const clicks = Number(row.metrics?.clicks);
    if (!date || date > today || Date.parse(today)-Date.parse(date) > maximumAgeDays*DAY || !q || brand.test(q) || !path ||
        !Number.isSafeInteger(impressions) || impressions < 1 || !Number.isSafeInteger(clicks) || clicks < 0 || clicks > impressions) continue;
    // Evolving snapshots can re-key a repeated row; its GA dimensions, not only its ID, must be unique.
    const key = JSON.stringify([q,path,date,keys[3] || null,keys[4] || null]);
    if (seen.has(key)) continue;
    seen.add(key); seen.add(row.id);
    rows.push({q,path,date,impressions,clicks,ref:row.id});
  }
  return rows;
}

// A historical snapshot must independently cover the requested window. Never
// concatenate truncated, differently scoped, or overlapping exports.
function comparableCoverage(snapshot, start, end) {
  const provider = snapshot?.sources?.find(s => s.source === "google_search_console");
  if (provider?.status !== "available" || provider.property !== "sc-domain:djelvio.nl" ||
      !Number.isSafeInteger(provider.rows) || provider.rows < 1 || provider.rows >= 25_000 ||
      !dateOnly(snapshot.measurementPeriod?.startDate) || snapshot.measurementPeriod.startDate > start ||
      !dateOnly(snapshot.measurementPeriod?.endDate) || snapshot.measurementPeriod.endDate < end) return false;
  const sourceRows = snapshot.evidence?.filter(r => r.source === "google_search_console") || [];
  return sourceRows.length === provider.rows && sourceRows.every(row =>
    row.collectionVersion === "gsc-v1" && row.metrics?.keys?.length === 5 && dateOnly(row.metrics.keys[2])) &&
    sourceRows.some(r => r.metrics.keys[2] >= end);
}

function compareWindows({snapshot, history, start, end, now}) {
  const priorEnd = addDays(start,-1), priorStart = addDays(priorEnd,-27);
  if (!comparableCoverage(snapshot,start,end)) return null;
  const captured = history.find(h=>comparableCoverage(h.snapshot,priorStart,priorEnd));
  if (!captured) return null;
  const inWindow = (snap, from, to) => usableGrowthRows(snap,now,70).filter(row=>row.date>=from&&row.date<=to);
  const current = inWindow(snapshot,start,end), previous = inWindow(captured.snapshot,priorStart,priorEnd);
  if (!current.length || !previous.length) return null;
  const deltas = (currentRows, priorRows) => {
    if (!currentRows.length || !priorRows.length) return null;
    const nowMetrics = metrics(currentRows), before = metrics(priorRows);
    return { current:nowMetrics, previous:before,
      delta:{impressions:nowMetrics.impressions-before.impressions,clicks:nowMetrics.clicks-before.clicks} };
  };
  return { scope:"disclosed_nonbrand_not_property_totals", days:28,
    periods:{current:{start,end},previous:{start:priorStart,end:priorEnd,sourceChecksum:captured.sourceChecksum}},
    nonBrand:deltas(current,previous), pages:commercialPages.map(p=>({path:p.path,
      landingPage:deltas(current.filter(r=>r.path===p.path),previous.filter(r=>r.path===p.path)),
      intentCluster:deltas(current.filter(r=>r.path===p.path&&p.terms.includes(r.q)),
        previous.filter(r=>r.path===p.path&&p.terms.includes(r.q)))})),
    interpretation:"descriptive_not_causal" };
}

function metrics(rows) {
  const result = rows.reduce((a,r) => ({impressions:a.impressions+r.impressions, clicks:a.clicks+r.clicks}),{impressions:0,clicks:0});
  return {...result, ctr:result.impressions ? result.clicks/result.impressions : null};
}

const decisions = [
  { id:"venue_sound", terms:/\b(?:zaalgeluid|geluidsinstallatie|geluidsbegrenzer|microfoon|soundcheck|opbouw|stroom)\b/, stage:"before_booking" },
  { id:"timing", terms:/\b(?:draaiboek|eindtijd|dagprogramma|volgorde|speeltijd|hoeveel uur)\b/, stage:"program_planning" },
  { id:"weather", terms:/\b(?:tuinfeest|binnenalternatief|regen|terras|buitenfeest)\b/, stage:"venue_shortlist" },
  { id:"multilingual", terms:/\b(?:internationale|tweetalig|meertalig|bilingual|international|english)\b/, stage:"guest_coordination" },
];

export function buildGrowthReview({snapshot, sourceChecksum, history = [], now = new Date()}={}) {
  const rows = usableGrowthRows(snapshot,now);
  const measuredEnd = rows.map(r=>r.date).sort().at(-1) || null;
  const start = measuredEnd ? addDays(measuredEnd,-27) : null;
  const reportedStart = dateOnly(snapshot?.measurementPeriod?.startDate);
  const finalized28 = Boolean(start && reportedStart && reportedStart <= start && Date.parse(localDate(now))-Date.parse(measuredEnd)<=10*DAY);
  const windowRows = finalized28 ? rows.filter(r=>r.date >= start && r.date <= measuredEnd) : [];
  const byPage = commercialPages.map(p=>{
    const matching = windowRows.filter(r=>r.path===p.path && p.terms.includes(r.q));
    const baseline = metrics(matching);
    const planId = sha256({policy:GROWTH_POLICY,id:p.id,title:p.title,description:p.description});
    return {path:p.path, itemId:p.id, planId, priority:p.priority, baseline, rationale:p.rationale,
      evidenceRefs:matching.slice(0,5).map(r=>r.ref),
      state:!finalized28 ? "observation_unavailable" : baseline.impressions < 20 ? "continue_observation" :
        baseline.ctr >= 0.03 ? "continue_observation" : "metadata_candidate"};
  }).sort((a,b)=>b.priority-a.priority || b.baseline.impressions-a.baseline.impressions);
  const leads = [];
  for (const page of commercialPages) {
    for (const d of decisions) {
      const observed = windowRows.filter(r=>r.path===page.path && d.terms.test(r.q) && !page.terms.includes(r.q));
      const m = metrics(observed);
      if (!m.impressions) continue;
      leads.push({path:page.path, decision:d.id, stage:d.stage, evidence:m,
        evidenceRefs:observed.slice(0,4).map(r=>r.ref), distinctObservedQueries:new Set(observed.map(r=>r.q)).size,
        state:"research_pending", releaseGuard:"independent_research_distinct_intent_and_approved_asset_required"});
    }
  }
  return { schemaVersion:GROWTH_POLICY, sourceChecksum:sourceChecksum || null, at:now.toISOString(),
    observation:{state:finalized28?"available_disclosed_queries_only":"unavailable",start:finalized28?start:null,end:finalized28?measuredEnd:null,
      metrics:finalized28?metrics(windowRows):null,
      comparison:finalized28?compareWindows({snapshot,history,start,end:measuredEnd,now}):null,
      attribution:null, generativeAi:null },
    pages:byPage, researchLeads:leads.sort((a,b)=>b.evidence.impressions-a.evidence.impressions).slice(0,10),
    holds:{siteBody:"requires_isolated_page_level_release_path", englishIndexing:"protected", indexingRequests:"human_or_documented_isolated_route_only"},
  };
}

export function hasObservationWindow({lastChangeAt, now = new Date(), verifiedTechnicalDefect = false} = {}) {
  if (!lastChangeAt || verifiedTechnicalDefect === true) return true;
  const value = Date.parse(lastChangeAt);
  return Number.isFinite(value) && now.getTime()-value>=HOURS_28_DAYS*3_600_000;
}
