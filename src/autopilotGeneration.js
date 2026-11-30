import { sha256 } from "./identity.js";

export const articleSchemaVersion = "elvio-seo-article-v1";

export async function generateArticle({ opportunity, client, model, maxAttempts = 2, extraValidation = () => [] } = {}) {
  if (!opportunity?.id || !opportunity?.evidence || !client || !model) throw new Error("ARTICLE_GENERATION_INPUT_REQUIRED");
  let last, errors = [], totals = null;
  for (let attempt = 1; attempt <= Math.min(2, maxAttempts); attempt += 1) {
    const response = await client({ model, opportunity, schemaVersion: articleSchemaVersion, attempt, maxOutputTokens: 5000, rejectionCodes:errors });
    last = response;
    const article = response?.article;
    errors = [...validateGeneratedArticle(article, opportunity), ...extraValidation(article)];
    if (response.usage) totals=Object.fromEntries(['inputTokens','outputTokens','estimatedUsd'].map(k=>[k, Number(((totals?.[k]||0)+(response.usage[k]||0)).toFixed(6))]));
    if (!errors.length) return { article, fingerprint: sha256(article), attempts: attempt, usage: totals, validation: { passed: true, errors: [] } };
  }
  return { article: last?.article || null, attempts: Math.min(2, maxAttempts), usage: totals, validation: { passed: false, errors }, held: true };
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
