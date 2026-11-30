import { buildWixDraftPayload } from "./wixDrafts.js";
import { verifyRetrievedDraft } from "./wixOneShotExecutor.js";
import { uploadVerifiedImage } from "./wixMedia.js";
import { evaluatePublicationWindow } from "./blogAutopilotPolicy.js";
import { verifyPublicArticle } from "./publicPageVerification.js";
import { createHash } from "node:crypto";
import { assertEditorialRoundTrip, bookingButton, buildEditorialRicos } from './editorialRicos.js';

const SITE_ID = "fe9762c6-cdbd-404c-ba42-c2b834b052e2";

async function json(fetchImpl, url, options, timeoutMs = 20_000) {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { const response = await fetchImpl(url, { ...options, signal: controller.signal }); if (!response.ok) throw new Error(`WIX_AUTOPILOT_HTTP_${response.status}`); return response.json(); } finally { clearTimeout(timer); }
}

export async function executeGeneralizedWixPublication({ candidate, draft, image, imageBytes, credential, ledger, now = new Date(), monthlyRecords = [], slotRecords = [], killSwitch = true, fetchImpl = fetch, publicVerifier = verifyPublicArticle } = {}) {
  if (killSwitch) return { status: "completed_no_publication", reason: "kill_switch_active", writesToWix: 0 };
  const window = evaluatePublicationWindow({ instant: now, killSwitch, monthlyRecords, slotRecords });
  if (!window.allowed) return { status: "completed_no_publication", reason: window.reason, writesToWix: 0 };
  if (!candidate?.stableArticleId || !/^[a-f0-9]{64}$/.test(candidate.contentFingerprint || "") || candidate.contentFingerprint !== draft?.contentFingerprint) throw new Error("WIX_AUTOPILOT_PREFLIGHT_FINGERPRINT_MISMATCH");
  if (draft?.validation?.valid !== true) throw new Error("WIX_AUTOPILOT_PREFLIGHT_DRAFT_INVALID");
  if (!Buffer.isBuffer(imageBytes) || !imageBytes.length || !image?.fileName || !image?.mimeType) throw new Error("WIX_AUTOPILOT_PREFLIGHT_IMAGE_MISSING");
  if (createHash("sha256").update(imageBytes).digest("hex") !== image.checksum) throw new Error("WIX_AUTOPILOT_PREFLIGHT_IMAGE_CHECKSUM_MISMATCH");
  if (typeof credential !== "string" || !credential.trim()) throw new Error("WIX_AUTOPILOT_PREFLIGHT_CREDENTIAL_MISSING");
  if (typeof ledger?.reserve !== "function" || typeof ledger?.transition !== "function") throw new Error("WIX_AUTOPILOT_PREFLIGHT_LEDGER_UNAVAILABLE");
  if (draft.editorial) buildEditorialRicos(draft.editorial,{id:'verified-after-wix-media',width:image.width,height:image.height,altText:image.altText});
  const reservation = await ledger.reserve({ monthKey: window.slot.monthKey, slotKey: window.slot.key, articleId: candidate.stableArticleId, contentFingerprint: candidate.contentFingerprint, exploratory: candidate.evidenceCategory === "evidence_backed_exploratory_opportunity" });
  if (!reservation.created) return { status: reservation.record?.state || "replay_blocked", reason: "existing_reservation", writesToWix: 0 };
  let record = reservation.record; const headers = { authorization: credential, "wix-site-id": SITE_ID, "content-type": "application/json" };
  try {
    const query = await json(fetchImpl, "https://www.wixapis.com/blog/v3/draft-posts/query", { method: "POST", headers, body: JSON.stringify({ query: { paging: { limit: 100 } }, fieldsets: ["URL"] }) });
    if (!Array.isArray(query.draftPosts) || query.draftPosts.length >= 100) throw new Error('WIX_DRAFT_INVENTORY_NOT_EXHAUSTIVE');
    if (query.draftPosts.some(item=>(item.seoSlug||item.slug)===draft.slug || item.title===draft.title)) throw new Error("WIX_AUTOPILOT_DUPLICATE_DRAFT");
    record = await ledger.transition(record.version, "image_request_started", { id: record.id, requestCounts: { image: 1, draft: 0, publish: 0 } });
    const uploaded = await uploadVerifiedImage({ fetchImpl, credential, siteId: SITE_ID, bytes: imageBytes, fileName: image.fileName, mimeType: image.mimeType });
    const wix = buildWixDraftPayload(draft, { sourceUrl: uploaded.mediaUrl });
    if (draft.editorial) {
      const {fileId:id,mediaUrl:url}=uploaded;
      if (!url || !url.startsWith('https://static.wixstatic.com/media/')) throw new Error('WIX_EDITORIAL_ASSET_URL_INVALID');
      const {width,height,altText}=image;
      wix.payload.draftPost.media={wixMedia:{image:{id,url,width,height}},displayed:true,custom:true,altText};
      wix.payload.draftPost.richContent=buildEditorialRicos(draft.editorial,{id,width,height,altText});
    }
    record = await ledger.transition(record.version, "draft_request_started", { id: record.id, requestCounts: { image: 1, draft: 1, publish: 0 }, wixImageFileId: uploaded.fileId });
    const created = await json(fetchImpl, "https://www.wixapis.com/blog/v3/draft-posts", { method: "POST", headers, body: JSON.stringify({ ...wix.payload, publish: false }) });
    if (!created.draftPost?.id) throw new Error("WIX_AUTOPILOT_DRAFT_RESPONSE_UNCERTAIN");
    record = await ledger.transition(record.version, "draft_created", { id: record.id, wixDraftId: created.draftPost.id });
    const retrieved = await json(fetchImpl, `https://www.wixapis.com/blog/v3/draft-posts/${encodeURIComponent(record.wixDraftId)}?fieldsets=RICH_CONTENT&fieldsets=URL`, { method: "GET", headers });
    const verification = verifyRetrievedDraft(retrieved.draftPost, wix.payload.draftPost, record.wixDraftId, SITE_ID);
    if (draft.editorial) assertEditorialRoundTrip(retrieved.draftPost.richContent,wix.payload.draftPost.richContent);
    record = await ledger.transition(record.version, "draft_verified", { id: record.id, draftVerification: verification });
    record = await ledger.transition(record.version, "publication_request_started", { id: record.id, requestCounts: { image: 1, draft: 1, publish: 1 } });
    const published = await json(fetchImpl, `https://www.wixapis.com/blog/v3/draft-posts/${encodeURIComponent(record.wixDraftId)}/publish`, { method: "POST", headers, body: "{}" });
    if (published.postId !== record.wixDraftId) throw new Error("WIX_AUTOPILOT_PUBLISH_RESPONSE_UNCERTAIN");
    record = await ledger.transition(record.version, "published", { id: record.id, wixPostId: published.postId });
    const expectedUrl = `https://www.djelvio.nl/post/${draft.slug}`;
    let publicVerification = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try { publicVerification = await publicVerifier({ url: expectedUrl, expected: { seoTitle: draft.seoTitle || draft.title, canonicalUrl: expectedUrl, h1: draft.title, h1Count: 1, ctaUrl: "https://www.djelvio.nl/contact", imageIdentity: uploaded.fileId, editorial:draft.editorial?{button:bookingButton,alt:image.altText,nativeListRequired:draft.editorial.sections.some(section=>section.bullets?.length>0)}:null } }); if (publicVerification.verified) break; } catch (error) { if (attempt === 4) throw error; }
      if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, 3000 * (attempt + 1)));
    }
    if (publicVerification?.verified !== true) throw new Error("WIX_AUTOPILOT_PUBLIC_VERIFICATION_FAILED");
    record = await ledger.transition(record.version, "publicly_verified", { id: record.id, publicUrl: expectedUrl, publicVerification });
    return { status: "published_verified", publicUrl: expectedUrl, wixPostId: published.postId, writesToWix: 3, slot: window.slot };
  } catch (error) {
    if (record && !["publicly_verified", "quarantined"].includes(record.state)) {
      try { await ledger.transition(record.version, "quarantined", { id: record.id, incidentCode: String(error.message || "unknown").slice(0, 120), uncertain: !["reserved"].includes(record.state) }); } catch { /* existing reservation still blocks replay */ }
    }
    throw error;
  }
}

