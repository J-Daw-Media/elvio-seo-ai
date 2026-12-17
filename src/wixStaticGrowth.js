import { commercialPages, GROWTH_POLICY, SITE_ORIGIN, hasObservationWindow } from "./soroGrowth.js";
import { sha256 } from "./identity.js";

const ROOT = "https://www.wixapis.com/promote/seo/v1/item-seo-tags/STATIC_PAGE";
const SITE_ID = "fe9762c6-cdbd-404c-ba42-c2b834b052e2";
export const GROWTH_CHANGE_COLLECTION = "growth_metadata_attempts_v2";
const norm = v => typeof v === "string" ? v.trim() : "";
const scripts = tags => tags.filter(t=>t.type === "script" && t.props?.type === "application/ld+json" && !t.disabled)
  .map(t=>sha256(JSON.parse(t.children))).sort();
const meta = (t,key) => t.type === "meta" && t.props?.name?.toLowerCase() === key;
const canonical = t => t.type === "link" && t.props?.rel?.toLowerCase() === "canonical";
const one = (arr, pred) => {const a=arr.filter(pred); if (a.length!==1) throw new Error("WIX_GROWTH_TAG_IDENTITY_UNVERIFIED");return a[0];};

function protectedTag(t) {
  const p=t.props||{};
  const n=(p.name||"").toLowerCase(), prop=(p.property||"").toLowerCase(), rel=(p.rel||"").toLowerCase();
  return t.type==="link" && ["canonical","alternate"].includes(rel) ||
    t.type==="meta" && (["robots","googlebot","bingbot","twitter:card","twitter:image"].includes(n) ||
      ["og:url","og:site_name","og:type","og:image","og:image:width","og:image:height"].includes(prop));
}
const critical = tags => tags.filter(protectedTag).map(t=>{
  const p=t.props||{};
  return [t.type,p.name||"",p.property||"",p.rel||"",p.content||"",p.href||"",p.hreflang||""];
}).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
const same = (a,b) => sha256(a) === sha256(b);

function stateFromTags(tags) {
  return {
    title:norm(one(tags,t=>t.type==="title").children),
    description:norm(one(tags,t=>meta(t,"description")).props.content),
    canonical:norm(one(tags,canonical).props.href),
    critical:critical(tags), schemas:scripts(tags),
  };
}

export function liveWixProof({url,tags,quotePath,observation}) {
  if (!Array.isArray(tags) || tags.length>150 || quotePath!=="/contact" || !observation) throw new Error("WIX_GROWTH_LIVE_PROOF_INCOMPLETE");
  return {...stateFromTags(tags), quotePath, url, observation};
}

export function prepareStaticMetadata({id,item,live,now=new Date(),lastChangeAt}={}) {
  const page = commercialPages.find(p=>p.id === id);
  if (!page || item?.itemType!=="STATIC_PAGE" || item.itemId!==id || item.hostPageId!==id || !Array.isArray(item.tags) || item.tags.length>30) throw new Error("WIX_GROWTH_TARGET_NOT_AUTHORIZED");
  if (!Array.isArray(item.resolvedTags) || !live?.observation || live.quotePath!=="/contact" ||
      live.url!==SITE_ORIGIN+page.path || live.canonical!==SITE_ORIGIN+page.path ||
      now.getTime()-Date.parse(live.observation)>20*60_000 || now.getTime()<Date.parse(live.observation) || !Number.isFinite(Date.parse(live.observation))) throw new Error("WIX_GROWTH_LIVE_PROOF_STALE_OR_WRONG");
  const resolved = stateFromTags(item.resolvedTags.map(r=>r.tag));
  if (resolved.critical.some(t=>/noindex/i.test(t[4])) || sha256(resolved.critical)!==(live.criticalDigest || sha256(live.critical)) ||
      !same(resolved.schemas,live.schemas) || resolved.title!==live.title || resolved.description!==live.description ||
      resolved.canonical!==live.canonical) throw new Error("WIX_GROWTH_DRAFT_LIVE_MISMATCH");
  if (live.title===page.title && live.description===page.description) return {state:"already_current",id,path:page.path};
  if (!hasObservationWindow({lastChangeAt,now})) return {state:"observation_window",id,path:page.path};
  const tags = structuredClone(item.tags);
  const ownTitle = one(tags,t=>t.type==="title"), ownDescription = one(tags,t=>meta(t,"description"));
  if (ownTitle.children!==live.title || ownDescription.props.content!==live.description) throw new Error("WIX_GROWTH_DRAFT_OWN_TAG_MISMATCH");
  ownTitle.children = page.title;
  ownDescription.props.content = page.description;
  return {state:"ready", id,path:page.path,
    attemptId:sha256({policy:GROWTH_POLICY,id,title:page.title,description:page.description}),
    expected:{title:page.title,description:page.description,canonical:live.canonical,criticalDigest:sha256(resolved.critical),schemas:live.schemas,quotePath:live.quotePath},
    before:{tags:item.tags,live}, afterTags:tags};
}

export function verifyStaticMetadata(plan, live) {
  if (!plan?.expected || live?.url!==SITE_ORIGIN+plan.path || !live.observation || Date.parse(live.observation)<Date.parse(plan.before.live.observation)) return false;
  const observed=Object.fromEntries(Object.keys(plan.expected).map(k=>[k,k==="criticalDigest" ? (live.criticalDigest || sha256(live.critical)) : live[k]]));
  return same(plan.expected,observed);
}

export function wixStaticMetadataClient({credential,fetchImpl=fetch}={}) {
  if (!credential) throw new Error("WIX_GROWTH_CREDENTIAL_MISSING");
  const headers={authorization:credential,"wix-site-id":SITE_ID,"content-type":"application/json"};
  const endpoint=id=>{
    if (!commercialPages.some(p=>p.id===id)) throw new Error("WIX_GROWTH_TARGET_NOT_AUTHORIZED");
    return ROOT+"/"+id;
  };
  return {
    async get(id) {
      const r=await fetchImpl(endpoint(id),{method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(10_000)});
      if (!r.ok) throw new Error(`WIX_GROWTH_METADATA_READ_HTTP_${r.status}`);
      return (await r.json()).itemSeoTags;
    },
    async write(plan) {
      const r=await fetchImpl(endpoint(plan.id),{method:"PATCH",headers,redirect:"error",signal:AbortSignal.timeout(15_000),
        body:JSON.stringify({itemSeoTags:{tags:plan.afterTags},fieldMask:"tags",publish:true})});
      if (!r.ok) throw new Error(`WIX_GROWTH_METADATA_WRITE_HTTP_${r.status}`);
      const item=(await r.json()).itemSeoTags;
      if (item?.itemId!==plan.id || !same(item.tags,plan.afterTags)) throw new Error("WIX_GROWTH_METADATA_RECEIPT_MISMATCH");
      return item;
    },
  };
}

export async function beginStaticMetadata({id,live,client,store,now=new Date(),lastChangeAt,baseline=null,allowWrite=false}={}) {
  const plan=prepareStaticMetadata({id,item:await client.get(id),live,now,lastChangeAt});
  if (plan.state!=="ready" || !allowWrite) return {...plan,state:plan.state==="ready"?"preflight_only":plan.state};
  if (!store?.create || !store?.get) throw new Error("WIX_GROWTH_DURABLE_STORE_REQUIRED");
  if (!baseline || baseline.path!==plan.path || !baseline.support || !Number.isSafeInteger(baseline.impressions) || baseline.impressions < 20) throw new Error("WIX_GROWTH_BASELINE_REQUIRED");
  // An immutable attempt is saved before the external call. The same payload can
  // never launch a second write; disputed results are reconciled by reading.
  const reserved=await store.create(GROWTH_CHANGE_COLLECTION,plan.attemptId,{...plan,baseline,at:now.toISOString(),state:"request_started"});
  if (!reserved.created) return {state:"existing_attempt_reconcile_only",attemptId:plan.attemptId,id,path:plan.path};
  try {
    await client.write(plan);
    await store.create(GROWTH_CHANGE_COLLECTION,plan.attemptId+":receipt",{at:new Date().toISOString(),state:"provider_accepted",path:plan.path,id});
    return {state:"provider_accepted_public_verification_pending",attemptId:plan.attemptId,id,path:plan.path};
  } catch (e) {
    await store.create(GROWTH_CHANGE_COLLECTION,plan.attemptId+":incident",{at:new Date().toISOString(),state:"held_no_retry",path:plan.path,id,
      code:/^WIX_GROWTH_[A-Z0-9_]+$/.test(e?.message||"")?e.message:"WIX_GROWTH_UNCERTAIN_RESPONSE"});
    return {state:"held_no_retry",attemptId:plan.attemptId,id,path:plan.path};
  }
}

export async function confirmStaticMetadata({attemptId,live,store,client,now=new Date()}={}) {
  if (!/^[a-f0-9]{64}$/.test(attemptId||"")) throw new Error("WIX_GROWTH_ATTEMPT_ID_INVALID");
  const plan=await store.get(GROWTH_CHANGE_COLLECTION,attemptId);
  if (!plan) throw new Error("WIX_GROWTH_PREIMAGE_MISSING");
  const item=await client.get(plan.id);
  if (!same(plan.afterTags,item?.tags) || !verifyStaticMetadata(plan,live)) {
    await store.create(GROWTH_CHANGE_COLLECTION,attemptId+":incident",{at:now.toISOString(),state:"held_no_retry",path:plan.path,id:plan.id,code:"WIX_GROWTH_PUBLIC_VERIFY_FAILED"});
    return {state:"held_public_verification_failed",path:plan.path};
  }
  await store.create(GROWTH_CHANGE_COLLECTION,attemptId+":verified",{at:now.toISOString(),state:"publicly_verified",path:plan.path,id:plan.id,
    endObservationAt:new Date(now.getTime()+28*86_400_000).toISOString()});
  return {state:"publicly_verified",path:plan.path,observationDays:28};
}

export async function restoreStaticMetadata({attemptId,live,client,store,now=new Date(),verifiedTechnicalDefect=false}={}) {
  if (verifiedTechnicalDefect!==true || !/^[a-f0-9]{64}$/.test(attemptId||"")) throw new Error("WIX_GROWTH_ROLLBACK_NOT_ELIGIBLE");
  const plan=await store.get(GROWTH_CHANGE_COLLECTION,attemptId);
  const received=await store.get(GROWTH_CHANGE_COLLECTION,attemptId+":receipt");
  if (!plan || !received || live?.url!==SITE_ORIGIN+plan.path || live.title!==plan.expected.title || live.description!==plan.expected.description ||
      !Number.isFinite(Date.parse(live.observation)) || Math.abs(now.getTime()-Date.parse(live.observation))>20*60_000 ||
      !same((await client.get(plan.id))?.tags,plan.afterTags)) throw new Error("WIX_GROWTH_ROLLBACK_INTERVENING_OR_UNVERIFIED");
  const guard=await store.create(GROWTH_CHANGE_COLLECTION,attemptId+":rollback",{at:now.toISOString(),path:plan.path,state:"rollback_request_started"});
  if (!guard.created) return {state:"existing_rollback_reconcile_only"};
  try {
    await client.write({...plan,afterTags:plan.before.tags});
    return {state:"rollback_provider_accepted_public_verification_pending",path:plan.path};
  } catch {
    return {state:"rollback_uncertain_no_retry",path:plan.path};
  }
}

const decode = value=>String(value||"").replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(full,s)=>{
  const names={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\u00a0"};
  try {return s[0]==="#" ? String.fromCodePoint(s[1].toLowerCase()==="x"?parseInt(s.slice(2),16):Number(s.slice(1))) : names[s.toLowerCase()];}
  catch {return full;}
});
const attributes = str => Object.fromEntries([...str.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
  .map(([,k,a,b,c])=>[k.toLowerCase(),decode(a??b??c)]));

export async function readWixPublicMetadata(path,{fetchImpl=fetch,now=()=>new Date()}={}) {
  if (!commercialPages.some(p=>p.path===path)) throw new Error("WIX_GROWTH_TARGET_NOT_AUTHORIZED");
  const url=SITE_ORIGIN+path;
  const r=await fetchImpl(url,{method:"GET",redirect:"error",cache:"no-store",headers:{accept:"text/html"},signal:AbortSignal.timeout(10_000)});
  if (!r.ok || (r.url&&r.url!==url) || !r.headers.get("content-type")?.includes("text/html") ||
      /noindex/i.test(r.headers.get("x-robots-tag")||"")) throw new Error("WIX_GROWTH_PUBLIC_FETCH_HELD");
  // Wix pages can carry large, unrelated application data. Bound the exact response.
  const reader=r.body?.getReader();
  if (!reader) throw new Error("WIX_GROWTH_PUBLIC_FETCH_EMPTY");
  const parts=[]; let bytes=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      bytes+=value.byteLength;
      if (bytes>4_500_000) throw new Error("WIX_GROWTH_PUBLIC_FETCH_TOO_LARGE");
      parts.push(value);
    }
  } finally {await reader.cancel().catch(()=>{});}
  const html=Buffer.concat(parts).toString("utf8");
  const head=html.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i)?.[1];
  if (!head || /Checking Your Request|Just a moment/i.test(head.slice(0,2000))) throw new Error("WIX_GROWTH_PUBLIC_FETCH_HELD");
  const tags=[...head.matchAll(/<(meta|link)\b([^>]*)>/gi)].map(([,type,attr])=>({type:type.toLowerCase(),props:attributes(attr)}));
  tags.push(...[...head.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/gi)].map(([,value])=>({type:"title",children:decode(value)})));
  for (const [,attr,children] of head.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const props=attributes(attr);
    if (props.type==="application/ld+json") tags.push({type:"script",props,children});
  }
  // Only an actual anchor on the intended page satisfies the quotation check.
  const quotePath=[...html.matchAll(/<a\b([^>]*)>/gi)].some(([,text])=>{
    const href=attributes(text).href;
    return href==="/contact" || href===SITE_ORIGIN+"/contact";
  })?"/contact":null;
  return liveWixProof({url,tags,quotePath,observation:now().toISOString()});
}

export async function runSlotMetadata({enabled=false,killSwitch=true,slot,review,client,readPublic,store,now=new Date()}={}) {
  if (!enabled || killSwitch || !slot?.key) return {state:"observation_only"};
  const candidates=(review?.pages||[]).filter(p=>p.state==="metadata_candidate").slice(0,5);
  for (const candidate of candidates) {
    if (!commercialPages.some(p=>p.id===candidate.itemId&&p.path===candidate.path)) continue;
    const guard=await store.get("growth_metadata_page_guard_v2",candidate.itemId);
    if (guard) continue; // one approved variant per page in v2; a future variant requires reconciliation and cooldown
    const live=await readPublic(candidate.path);
    const item=await client.get(candidate.itemId);
    const plan=prepareStaticMetadata({id:candidate.itemId,item,live,now:new Date(Math.max(now.getTime(),Date.parse(live.observation)))});
    if (plan.state!=="ready") continue;
    if (!(await store.create("growth_metadata_slot_v2",slot.key,{path:candidate.path,at:now.toISOString()})).created) return {state:"slot_already_reconciled"};
    if (!(await store.create("growth_metadata_page_guard_v2",candidate.itemId,{attemptId:plan.attemptId,at:now.toISOString(),path:candidate.path})).created) return {state:"page_already_guarded"};
    const receipt=await beginStaticMetadata({id:candidate.itemId,live,client,store,
      now:new Date(Math.max(now.getTime(),Date.parse(live.observation))),allowWrite:true,
      baseline:{path:candidate.path,support:"stored_finalized_search_console_disclosed_rows",impressions:candidate.baseline.impressions,
        clicks:candidate.baseline.clicks,period:review.observation}});
    if (receipt.state!=="provider_accepted_public_verification_pending") return receipt;
    return confirmStaticMetadata({attemptId:receipt.attemptId,live:await readPublic(candidate.path),store,client,now});
  }
  return {state:"no_safe_metadata_candidate"};
}
