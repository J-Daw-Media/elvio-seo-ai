import { metadataAccessToken } from "./googleAuth.js";
import { FirestoreInterfaceReader } from "./firestoreReadClient.js";
import { FirestoreRestTransactionClient } from "./wixAttemptLedger.js";
import { FirestorePublisherStore } from "./publisherStore.js";
import { FirestoreAutopilotExecutionLedger } from "./autopilotExecutionLedger.js";
import { runPublisherPipeline } from "./publisherOrchestrator.js";
import { generateProductionArticle } from "./vertexArticleGenerator.js";
import { loadBundledCreativeStudioRegistry, verifyCreativeStudioProductionAccess } from "./creativeStudioProduction.js";
import { executeGeneralizedWixPublication } from "./generalizedWixPublisher.js";
import { editorialFailures } from "./editorialRicos.js";
import { publicationSlotAt } from "./blogAutopilotPolicy.js";
import { reuseOrGenerate } from "./publisherGenerationReceipt.js";
import { buildGrowthReview } from "./soroGrowth.js";
import { researchGrowthLeads } from "./soroResearch.js";
import { verifiedWixGrowthAppToken } from "./wixGrowthAppIdentity.js";
import { stableId } from "./identity.js";
import { readWixPublicMetadata, runSlotMetadata, wixStaticMetadataClient } from "./wixStaticGrowth.js";

const PROJECT = "crm2026-497707";
const SITE_ID = "fe9762c6-cdbd-404c-ba42-c2b834b052e2";
const approvedBusinessFacts = Object.freeze([
  "Allround DJ Elvio heeft meer dan 20 jaar ervaring als DJ.",
  "De muzikale invulling wordt per aanvraag afgestemd op het evenement, de locatie en de gasten.",
  "De complete drive-in met professioneel geluid en licht is het standaardaanbod.",
  "Beschikbaarheid en de exacte uitvoering worden altijd per aanvraag bevestigd.",
]);

async function readJson(url, token) { const response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) }); if (!response.ok) throw new Error(`PUBLISHER_READ_HTTP_${response.status}`); return response.json(); }

async function latestSnapshot({ projectId, token, bucket }) {
  const reader = new FirestoreInterfaceReader({ projectId, accessTokenProvider: async () => token, maxRecords: 100 });
  const executions = await reader.list("executions", { limit: 100 });
  const snapshots = executions.filter((item) => item.snapshotObject).sort((a, b) => String(b.generatedAt).localeCompare(String(a.generatedAt)));
  const latest = snapshots[0];
  if (!latest) throw new Error("PUBLISHER_SNAPSHOT_NOT_FOUND");
  const readSnapshot = item => readJson(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(item.snapshotObject)}?alt=media`,token);
  return { latest, snapshot: await readSnapshot(latest), snapshots, readSnapshot };
}

export async function boundedGrowthHistory({snapshots, latest, readSnapshot}) {
  const end = Date.parse(latest.measurementPeriod?.endDate);
  if (!Number.isFinite(end)) return [];
  const candidates = snapshots.filter(item => {
    const gap = (end - Date.parse(item.measurementPeriod?.endDate))/86_400_000;
    return item.snapshotObject !== latest.snapshotObject && /^[a-f0-9]{64}$/.test(item.snapshotChecksum || "") &&
      gap >= 23 && gap <= 30;
  }).slice(0,2);
  const outcomes = await Promise.allSettled(candidates.map(async item=>({
    sourceChecksum:item.snapshotChecksum, snapshot:await readSnapshot(item),
  })));
  return outcomes.filter(result=>result.status==="fulfilled").map(result=>result.value);
}

async function secretValue({ projectId, name, token }) {
  const payload = await readJson(`https://secretmanager.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/secrets/${encodeURIComponent(name)}/versions/latest:access`, token);
  if (!payload.payload?.data) throw new Error("PUBLISHER_SECRET_EMPTY");
  return Buffer.from(payload.payload.data, "base64").toString("utf8").trim();
}

async function wixInventory(credential) {
  const response = await fetch("https://www.wixapis.com/blog/v3/posts/query", { method: "POST", headers: { authorization: credential, "wix-site-id": SITE_ID, "content-type": "application/json" }, body: JSON.stringify({ query: { paging: { limit: 100 } }, fieldsets: ["URL","RICH_CONTENT"] }), signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`PUBLISHER_WIX_INVENTORY_HTTP_${response.status}`);
  const payload = await response.json();
  if (!Array.isArray(payload.posts) || payload.posts.length >= 100) throw new Error('PUBLISHER_WIX_INVENTORY_NOT_EXHAUSTIVE');
  const nodeText=(nodes=[])=>nodes.map(node=>node.textData?.text || nodeText(node.nodes || [])).join(' ');
  return payload.posts.map((item) => ({
    id: item.id, title: item.title, slug: item.seoSlug || item.slug, url: item.url,
    body: nodeText(item.richContent?.nodes).slice(0,50000),
    headings: (item.richContent?.nodes || []).filter(node => node.type === "HEADING").map(node => nodeText(node.nodes)),
  }));
}

async function storageObjectBytes({ bucket, objectName, token }) {
  const response = await fetch(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(objectName)}?alt=media`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`PUBLISHER_ASSET_HTTP_${response.status}`); return Buffer.from(await response.arrayBuffer());
}

export async function runProductionPublisher({ env = process.env, now = new Date(), tokenProvider = metadataAccessToken, fetchImpl = fetch } = {}) {
  const projectId = env.GOOGLE_CLOUD_PROJECT || PROJECT; const bucket = env.SEO_STORAGE_BUCKET || `${projectId}-elvio-seo-ai`;
  const mode = env.BLOG_AUTOPILOT_MODE || "readiness"; const killSwitch = String(env.BLOG_AUTOPILOT_KILL_SWITCH ?? "true").toLowerCase() !== "false";
  if (mode==="full" && !publicationSlotAt(now)) return {status:"completed_no_publication",reason:"outside_authorized_slot",writesToWix:0};
  if (mode === 'monitored_trial' && (killSwitch || !trialSlotAllowed(env.BLOG_AUTOPILOT_TRIAL_SLOT_KEY, now) ||
      !/^seo-article:[0-9a-f]{32}$/.test(env.BLOG_AUTOPILOT_TRIAL_ARTICLE_ID || "") ||
      ![env.BLOG_AUTOPILOT_TRIAL_GENERATION_ID,env.BLOG_AUTOPILOT_TRIAL_CONTENT_FINGERPRINT].every(value=>/^[a-f0-9]{64}$/.test(value || "")))) return {status:'completed_no_publication',reason:'unarmed_or_outside_exact_trial_slot',writesToWix:0};
  const token = await tokenProvider();
  const { latest, snapshot, snapshots, readSnapshot } = await latestSnapshot({ projectId, token, bucket });
  const credential = await secretValue({ projectId, name: env.WIX_PUBLISHER_SECRET || "elvio-seo-wix-publisher", token });
  const existingContent = await wixInventory(credential);
  const assets = loadBundledCreativeStudioRegistry();
  const creative = await verifyCreativeStudioProductionAccess({ records: assets, bucket, objectPrefix: env.CREATIVE_STUDIO_OBJECT_PREFIX, accessToken: token, fetchImpl });
  if (creative.status !== "available") throw new Error("PUBLISHER_CREATIVE_STUDIO_UNAVAILABLE");
  const client = new FirestoreRestTransactionClient({ projectId, accessToken: token, fetchImpl });
  const store = new FirestorePublisherStore({ client });
  const ledger = new FirestoreAutopilotExecutionLedger({ client });
  const incidentReader = new FirestoreInterfaceReader({ projectId, accessTokenProvider: async () => token, maxRecords: 100, fetchImpl });
  const incidentHistory = await incidentReader.list("publisher_incidents_v1", { limit: 100 });
  const unresolved = unresolvedIncidents(incidentHistory);
  const effectiveKillSwitch = killSwitch || (mode !== "readiness" && unresolved.length > 0);
  const model = env.BLOG_GENERATION_MODEL || "gemini-3.8-flash";
  let growth = null;
  let growthReview = null;
  const auditOnly = mode === "readiness" && env.SORO_GROWTH_AUDIT_ONLY === "true";
  const slot = publicationSlotAt(now);
  if (auditOnly || (mode === "full" && slot)) {
    try {
      const history = await boundedGrowthHistory({snapshots,latest,readSnapshot});
      const review = buildGrowthReview({snapshot, sourceChecksum:latest.snapshotChecksum, history, now});
      review.independentResearch = await researchGrowthLeads({leads:review.researchLeads,fetchImpl,now});
      growthReview = review;
      const reviewId = stableId("soro-growth-review", {slot:auditOnly ? "readiness" : slot.key, source:latest.snapshotChecksum,
        implementation:"finalized_comparison_v1"});
      const stored = await store.create("growth_reviews_v2",reviewId,{...review,id:reviewId,slot:auditOnly ? null : slot.key});
      growth = { reviewId, state:stored.created?"recorded":"existing_review", observation:review.observation.state,
        metadataCandidates:review.pages.filter(p=>p.state==="metadata_candidate").length, researchLeads:review.researchLeads.length,
        comparablePeriods:review.observation.comparison!==null, externalEvidenceReads:review.independentResearch.requests };
    } catch {
      // These derived reports cannot decide if an existing article slot may run.
      growth = {state:"growth_review_unavailable"};
    }
    if (auditOnly) return {status:growth.state==="growth_review_unavailable"?"growth_readiness_unavailable":"growth_readiness_verified",
      growth, sourceSnapshot:latest.snapshotObject, sourceChecksum:latest.snapshotChecksum, writesToWix:0};
  }
  const generate = (opportunity) => reuseOrGenerate({
    store, opportunity, model, approvedBusinessFacts, trialGenerationId:mode==="monitored_trial"?env.BLOG_AUTOPILOT_TRIAL_GENERATION_ID:null,
    generate:()=>generateProductionArticle({ opportunity, approvedBusinessFacts, accessTokenProvider: async () => token, projectId, fetchImpl, model, editorialGate:editorialFailures }),
  });
  const publish = async ({ candidate, draft, image, ...context }) => {
    const actualNow = new Date();
    if (mode === 'monitored_trial' && !trialSlotAllowed(env.BLOG_AUTOPILOT_TRIAL_SLOT_KEY, actualNow)) return {status:'completed_no_publication',reason:'trial_window_closed_before_write',writesToWix:0};
    const objectName = `${String(env.CREATIVE_STUDIO_OBJECT_PREFIX || "elvio-seo-ai/creative-studio/approved-assets").replace(/\/$/, "")}/${image.fileName}`;
    const imageBytes = await storageObjectBytes({ bucket, objectName, token });
    return executeGeneralizedWixPublication({ candidate, draft, image, imageBytes, credential, ledger, killSwitch:effectiveKillSwitch, fetchImpl, ...context, now:actualNow });
  };
  try {
    const result = await runPublisherPipeline({
      evidence: snapshot.evidence || [], existingContent, assets, sourceFingerprint: latest.snapshotChecksum,
      mode, killSwitch: effectiveKillSwitch, now, generate, publish, requireEditorial:true,
      discoveryInventoryComplete: existingContent.length > 0 && existingContent.every(item => item.id && item.title && item.slug && item.body),
      trialArticleId: mode === "monitored_trial" ? env.BLOG_AUTOPILOT_TRIAL_ARTICLE_ID : null,
      trialFingerprint: mode === "monitored_trial" ? env.BLOG_AUTOPILOT_TRIAL_CONTENT_FINGERPRINT : null,
      runtimeHealth: { credentialHealth: "verified_runtime_access", creativeStudioHealth: "verified", sourceEvidenceHealth: "verified", unresolvedCriticalIncidentCount: unresolved.length },
      persistEvent: (event) => store.persistEvent(event), persistExecution: (execution) => store.persistExecution(execution),
    });
    if (result.status === "completed_no_publication") {
      for (const incident of unresolved.filter((item) => recoverableRuntimeIncident(item.code))) {
        await store.persistIncident({ state: "resolved", code: incident.code, resolvesIncidentId: incident.id || null, createdAt: now.toISOString(), killSwitchRequired: false });
      }
    }
    let websiteMetadata = {state:"observation_only"};
    if (mode==="full" && growthReview && !effectiveKillSwitch && slot &&
        env.SORO_GROWTH_METADATA==="enabled" && typeof result.writesToWix==="number" &&
        result.writesToWix===0 && result.status==="completed_no_publication") {
      try {
        // The conventional blog credential must never be reused for static SEO.
        // This distinct secret is intentionally absent until Wix app approval.
        const configuration=JSON.parse(await secretValue({projectId,token,name:"elvio-seo-wix-static-app"}));
        const seoToken=await verifiedWixGrowthAppToken({configuration,siteId:SITE_ID,fetchImpl,now:new Date()});
        websiteMetadata=await runSlotMetadata({enabled:true,killSwitch:effectiveKillSwitch,slot,review:growthReview,store,now,
          client:wixStaticMetadataClient({credential:seoToken,fetchImpl}),
          readPublic:path=>readWixPublicMetadata(path,{fetchImpl})});
      } catch {
        websiteMetadata={state:"held_no_retry",reason:"static_metadata_scope_or_public_verification_unavailable"};
      }
    }
    return { ...result, growth, websiteMetadata, sourceSnapshot: latest.snapshotObject, sourceChecksum: latest.snapshotChecksum, model: env.BLOG_GENERATION_MODEL || "gemini-3.8-flash", creativeAssetsVerified: creative.verifiedAssets, configuredKillSwitch: killSwitch, killSwitch: effectiveKillSwitch, siteId: SITE_ID };
  } catch (error) {
    await store.persistIncident({ state: "open", code: sanitizeIncidentCode(error), createdAt: now.toISOString(), killSwitchRequired: true });
    throw error;
  }
}

export function trialSlotAllowed(slotKey, now) {
  return /^\d{4}-\d{2}:day-(03|08|13|18|23|28)$/.test(slotKey || '') && publicationSlotAt(now)?.key === slotKey;
}

function unresolvedIncidents(records = []) {
  const latest = new Map();
  for (const item of [...records].sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")))) if (item.code) latest.set(item.code, item);
  return [...latest.values()].filter((item) => item.state === "open" && item.killSwitchRequired === true);
}

function recoverableRuntimeIncident(code) {
  return /^(VERTEX_|PUBLISHER_(CREATIVE_STUDIO|SNAPSHOT|SECRET|READ))/i.test(String(code || ""));
}

export function sanitizeIncidentCode(error) {
  const message = String(error?.message || "PUBLISHER_UNKNOWN_FAILURE");
  if (/abort|timeout/i.test(message)) return "VERTEX_GENERATION_TIMEOUT";
  const value = message.toUpperCase();
  return /^[A-Z0-9_:-]{1,120}$/.test(value) ? value : "PUBLISHER_SANITIZED_FAILURE";
}

if (process.argv[1] && new URL(import.meta.url).pathname.replace(/^\/(.:\/)/, "$1") === process.argv[1].replaceAll("\\", "/")) {
  runProductionPublisher().then((result) => console.log(JSON.stringify(result))).catch((error) => { console.error(JSON.stringify({ status: "failed", reason: error.message })); process.exitCode = 1; });
}

