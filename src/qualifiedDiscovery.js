import { stableId } from "./identity.js";
import { independentPlanningSources, opportunityEvidenceCategories as categories } from "./opportunityEvidence.js";
import { selectApprovedAsset } from "./creativeStudioRegistry.js";
import { researchedBriefs, existingPageIntents } from "./discoveryBriefs.js";

const normalize = value => String(value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const has = (text, term) => ` ${normalize(text)} `.includes(` ${normalize(term)} `);
const fresh = (date, now, days) => {
  const age = new Date(now).getTime() - Date.parse(date);
  return Number.isFinite(age) && age >= 0 && age <= days * 86_400_000;
};
function sitePath(value) {
  try {
    const url = new URL(value, "https://www.djelvio.nl");
    if (url.protocol === "https:" && ["djelvio.nl", "www.djelvio.nl"].includes(url.hostname)) return decodeURIComponent(url.pathname).replace(/\/$/, "") || "/";
  } catch { /* malformed evidence is not used */ }
  return null;
}

function measuredQueries(evidence, queries, path, evaluatedAt) {
  const wanted = new Set(queries.map(normalize));
  const rows = new Map(), refs = new Set();
  for (const row of evidence) {
    const key = normalize(row.keyword);
    if (row.source !== "google_search_console" || !row.id || refs.has(row.id) || !wanted.has(key) || sitePath(row.landingPage) !== path) continue;
    const end = row.metrics?.keys?.[2] || row.measurementPeriod?.endDate;
    if (!fresh(end, evaluatedAt, 31) || !(Number(row.metrics?.impressions) > 0)) continue;
    refs.add(row.id);
    const summary = rows.get(key) || { query: key, impressions: 0, clicks: 0, refs: [] };
    summary.impressions += Number(row.metrics.impressions);
    summary.clicks += Number(row.metrics.clicks || 0);
    summary.refs.push(row.id);
    rows.set(key, summary);
  }
  return [...rows.values()].map(({refs, ...counts}) => ({...counts, ref: refs[0], rowCount: refs.length}));
}

function overlapFor(brief, existingContent) {
  const [eventTerms, subjectTerms] = brief.covered;
  return existingContent.flatMap(page => {
    const title = page.title || "";
    const headings = page.headings || [];
    const body = page.body || "";
    if (!eventTerms.some(term => has(`${title} ${page.slug} ${body}`, term))) return [];
    const topicTitle = (brief.titleIntent || subjectTerms).some(term => has(title, term));
    const howToHeading = headings.some(heading => (brief.headingsIntent || subjectTerms).some(term => has(heading, term)));
    const subjectInBody = subjectTerms.filter(term => has(body, term)).length;
    // A passing mention is not a competing guide. Headline or deliberate section coverage is.
    if (!(topicTitle || howToHeading || subjectInBody)) return [];
    return [{ title, slug: page.slug, id: page.id, strength: topicTitle || (howToHeading && subjectInBody >= 2) ? "same_intent" : "adjacent" }];
  }).slice(0, 10);
}

function baseRecord(brief, sourceFingerprint, evaluatedAt) {
  return {
    id: stableId("seo-autopilot-candidate", { topic: brief.topic, sourceFingerprint }),
    stableArticleId: stableId("seo-article", { topic: brief.topic }),
    topic: brief.topic, category: brief.category,
    sourceFingerprint: sourceFingerprint || null, evaluatedAt, evidenceEvaluatedAt: evaluatedAt,
  };
}

export function articlePlanFailures(article, plan = {}) {
  const contract = plan.focusContract;
  if (!contract) return [];
  const sections = Array.isArray(article?.sections) ? article.sections : [];
  const textBlocks = sections.flatMap(section => [section.heading, ...(section.paragraphs || []), ...(section.bullets || [])]);
  const nearTitle = [article?.title, ...sections.map(section => section.heading)].join(" ");
  const combined = [article?.title, ...(article?.intro || []), ...textBlocks].join(" ");
  const matches = (text, terms) => terms.some(term => term.endsWith("*")
    ? normalize(text).split(" ").some(word => word.startsWith(normalize(term)))
    : has(text, term));
  const errors = [];
  if (!contract.headline.every(terms => matches(nearTitle, terms)) || !matches(combined, contract.context)) errors.push("editorial_distinct_intent_heading");
  if (!contract.roles.every(terms => matches(combined, terms))) errors.push("editorial_role_ownership_unclear");
  for (const {name,subject,action} of contract.actions) {
    if (!textBlocks.some(block => matches(block, subject) && matches(block, action))) errors.push(`editorial_action_missing_${name}`);
  }
  if (plan.practicalFormat === "action_checklist" && (article?.practicalChecklistStructured !== true ||
      !sections.some(section => section.bullets?.length >= 3 && section.bullets.length <= 5))) errors.push("editorial_handoff_checklist_missing");
  return errors;
}

export function qualifyDiscovery({ evidence = [], existingContent = [], assets = [], sourceFingerprint, evaluatedAt, inventoryComplete = false, briefs = researchedBriefs } = {}) {
  const readyAssets = assets.filter(x => x.width >= 900 && x.width / x.height >= 1.25 && x.width / x.height <= 2.5);
  const records = [];
  for (const brief of briefs) {
    const firstParty = measuredQueries(evidence, brief.queries, brief.servicePath, evaluatedAt);
    const overlap = overlapFor(brief, existingContent);
    const competing = overlap.find(page => page.strength === "same_intent");
    const sources = fresh(brief.reviewedAt, evaluatedAt, 31) ? brief.sources : [];
    const suitableAssets = readyAssets.filter(x => x.tags?.some(tag => brief.imageTags.includes(tag)));
    const image = selectApprovedAsset(suitableAssets, { topicTags: brief.imageTags });
    const refs = firstParty.map(query => ({ type: "related_first_party_search", ref: query.ref, detail: query.query }));
    refs.push(...sources.map(source => ({type:"verified_external_search_evidence", ref:source.url, detail:source.observation})));
    const independentlyObserved = independentPlanningSources(refs) >= 2;
    const supported = inventoryComplete && !competing && independentlyObserved && image.available;
    if (supported) refs.push(
      { type:"commercial_search_intent", ref:`intent:${brief.intent}` },
      { type:"site_content_gap", ref:`inventory:${sourceFingerprint}` },
      { type:"distinct_editorial_value", ref:`brief:${brief.reviewedAt}:${brief.category}` },
      { type:"verified_service_connection", ref:`https://www.djelvio.nl${brief.servicePath}` },
    );
    records.push({
      ...baseRecord(brief, sourceFingerprint, evaluatedAt), searchIntent: brief.intent,
      evidenceCategory: categories.exploratory, evidenceStrength: supported ? "sufficient" : "insufficient",
      opportunityScore: supported ? 85 : 35,
      commercialObjective: "qualified_direct_inquiry", opportunityType: "new_article",
      audience: brief.audience, distinctiveAngle: brief.angle, editorialBrief: brief.comparison,
      focusContract: brief.focusContract || null, practicalFormat: brief.practicalFormat || null,
      supportingSources: sources, adjacentPages: overlap, existingContentOverlap: competing || null,
      existingPageBetterTarget: Boolean(competing), cannibalizationRisk: competing ? "high" : "low",
      suggestedInternalLinks: [`https://www.djelvio.nl${brief.servicePath}`, "https://www.djelvio.nl/contact"],
      imageTags: brief.imageTags, approvedImagery: image.available ? [image.asset.assetId] : [],
      evidenceFactors: refs, relatedQueries: firstParty.map(row => ({...row, scope:"related_service_not_exact_article_demand"})),
      firstPartyImpressions: firstParty.reduce((sum, row) => sum + row.impressions, 0),
      state: competing ? "existing_page_optimization_recommended" : supported ? "eligible_for_generation" : "research_pending",
      reason: competing ? "existing_content_same_intent" : supported ? "independently_validated_editorial_gap" :
        !inventoryComplete ? "native_inventory_incomplete" : !independentlyObserved ? "specific_public_evidence_incomplete" : "topic_appropriate_approved_imagery_missing",
    });
  }
  for (const row of existingPageIntents) {
    const relatedQueries = measuredQueries(evidence, row.queries, row.path, evaluatedAt);
    if (!relatedQueries.length || (row.kind === "existing_article" && !existingContent.some(x => `/post/${x.slug}` === row.path))) continue;
    const orgRows = evidence.filter(x => x.source === "ga4" && x.id && x.metrics?.channel === "Organic Search" && sitePath(x.landingPage) === row.path && fresh(x.measurementPeriod?.endDate, evaluatedAt, 31));
    const organicSessions = orgRows.length ? orgRows.reduce((n,x) => n + Number(x.metrics.sessions || 0), 0) : null;
    records.push({
      ...baseRecord(row, sourceFingerprint, evaluatedAt), searchIntent: row.intent, opportunityType: row.kind,
      state: "existing_page_optimization_recommended",
      optimizationAuthorization: row.kind === "commercial_landing_page" ? "routine_with_production_guards" : "existing_article_only",
      reason: "first_party_search_matches_existing_page", evidenceStrength: "sufficient", evidenceCategory: categories.existingPage,
      existingPageBetterTarget: true, commercialObjective: "qualified_direct_inquiry",
      existingContentOverlap: { path:row.path }, suggestedImprovement: row.recommendation, relatedQueries, organicSessions,
      evidenceFactors: [...relatedQueries.map(query => ({type:"direct_first_party_search",ref:query.ref})), ...orgRows.map(x=>({type:"existing_landing_page_performance",ref:x.id}))],
      firstPartyImpressions: relatedQueries.reduce((sum,x)=>sum+x.impressions,0), opportunityScore: 70,
    });
  }
  return records;
}
