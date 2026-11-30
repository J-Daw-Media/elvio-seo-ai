import { sha256 } from "./identity.js";

export const articleSchemaVersion = "elvio-seo-article-v3";

function shape(article, errors) {
  const sections=Array.isArray(article?.sections) ? article.sections : [];
  const words=value=>String(value||"").trim().split(/\s+/).filter(Boolean).length;
  return {
    introCount:Array.isArray(article?.intro) ? article.intro.length : 0,
    sections:sections.length, paragraphWordCounts:sections.flatMap(s=>(Array.isArray(s?.paragraphs)?s.paragraphs:[]).map(words)).slice(0,30),
    listItemWordCounts:sections.flatMap(s=>Array.isArray(s?.bullets)?[s.bullets.slice(0,8).map(words)]:[]).slice(0,8),
    practicalChecklistStructured:article?.practicalChecklistStructured ?? null,
    roleAndIntentFailures:errors.filter(code=>/editorial_(distinct_intent|role_ownership|action_missing|handoff_)/.test(code)),
    unsupportedClaimsReported:Array.isArray(article?.unsupportedClaims) ? article.unsupportedClaims.length : null,
  };
}

export async function generateArticle({ opportunity, client, model, maxAttempts = 2, extraValidation = () => [] } = {}) {
  if (!opportunity?.id || !opportunity?.evidence || !client || !model) throw new Error("ARTICLE_GENERATION_INPUT_REQUIRED");
  let last, errors = [], totals = null;
  const attemptTrace = [];
  for (let attempt = 1; attempt <= Math.min(2, maxAttempts); attempt += 1) {
    const response = await client({ model, opportunity, schemaVersion: articleSchemaVersion, attempt, maxOutputTokens: 5000, rejectionCodes:errors, previousArticle:last?.article || null });
    last = response;
    const article = response?.article;
    errors = [...validateGeneratedArticle(article, opportunity), ...extraValidation(article)];
    if (response.usage) totals=Object.fromEntries(['inputTokens','outputTokens','estimatedUsd'].map(k=>[k, Number(((totals?.[k]||0)+(response.usage[k]||0)).toFixed(6))]));
    attemptTrace.push({attempt, status:errors.length?"held":"passed", codes:errors, structure:shape(article,errors), usage:response.usage || null});
    if (!errors.length) return { article, fingerprint: sha256(article), attempts: attempt, attemptTrace, usage: totals, validation: { passed: true, errors: [] } };
  }
  return { article: null, attempts: Math.min(2, maxAttempts), attemptTrace, usage: totals, validation: { passed: false, errors }, held: true };
}

export function validateGeneratedArticle(article, opportunity = {}) {
  const errors = [];
  if (!article?.title || !article?.seoTitle || !article?.seoDescription || !article?.excerpt) errors.push("metadata_incomplete");
  if (!Array.isArray(article?.sections) || article.sections.length < 3) errors.push("body_incomplete");
  if (article?.h1 !== article?.title) errors.push("authoritative_h1_mismatch");
  if (article?.ctaUrl !== "https://www.djelvio.nl/contact") errors.push("cta_invalid");
  if (!Array.isArray(article?.evidenceRefs) || !article.evidenceRefs.includes(opportunity.evidence?.id)) errors.push("evidence_untraceable");
  if (article?.unsupportedClaims?.length) errors.push("unsupported_claims");
  return errors;
}
