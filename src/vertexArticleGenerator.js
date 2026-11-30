import { generateArticle } from "./autopilotGeneration.js";
import { articlePlanFailures } from "./qualifiedDiscovery.js";

export const vertexGenerationDefaults = Object.freeze({
  location: "global", model: "gemini-3.8-flash", maxAttempts: 2, maxOutputTokens: 5000,
  temperature: 0.35, requestTimeoutMs: 180_000,
  inputUsdPerMillionTokens: 0.75, outputUsdPerMillionTokens: 3.75,
});

const responseSchema = {
  type: "OBJECT", required: ["title", "seoTitle", "seoDescription", "excerpt", "h1", "intro", "sections", "ctaHeading", "ctaSupporting", "ctaUrl", "evidenceRefs", "unsupportedClaims"],
  properties: {
    title: { type: "STRING" }, seoTitle: { type: "STRING" }, seoDescription: { type: "STRING" }, excerpt: { type: "STRING" }, h1: { type: "STRING" },
    intro: { type: "ARRAY", minItems: 2, maxItems: 3, items: { type: "STRING" } },
    sections: { type: "ARRAY", minItems: 4, maxItems: 6, items: { type: "OBJECT", required: ["heading", "paragraphs"], properties: { heading: { type: "STRING" }, paragraphs: { type: "ARRAY", minItems: 1, items: { type: "STRING" } }, listHeading:{type:"STRING"}, bullets:{type:"ARRAY",maxItems:6,items:{type:"STRING"}}, perspective:{type:"BOOLEAN"} } } },
    ctaHeading:{type:"STRING"}, ctaSupporting:{type:"STRING"},
    ctaText: { type: "STRING" }, ctaUrl: { type: "STRING" }, internalLinks: { type: "ARRAY", items: { type: "STRING" } },
    evidenceRefs: { type: "ARRAY", items: { type: "STRING" } }, unsupportedClaims: { type: "ARRAY", items: { type: "STRING" } },
  },
};

function promptFor(opportunity, facts) {
  const angle = opportunity.distinctiveAngle ? `\nDoelgroep: ${opportunity.audience}\nUitwerking: ${opportunity.distinctiveAngle}\nAfbakening: ${opportunity.editorialBrief}\nOnderbouwing voor de redacteur (geen marktcijfers of claims over DJ Elvio): ${(opportunity.supportingSources || []).map(s => s.observation).join(' ')}\nMogelijke interne links: ${(opportunity.suggestedInternalLinks || []).join(' ')}` : "";
  return `Schrijf een praktisch, professioneel Nederlands artikel voor Allround DJ Elvio.\nOnderwerp: ${opportunity.topic}\nZoekintentie: ${opportunity.searchIntent}\nCommercieel doel: ${opportunity.commercialObjective}\nEvidence-ID voor evidenceRefs: ${opportunity.evidence.id}\nGerelateerde zoekvragen (geen bewijs van volume voor dit artikel): ${(opportunity.relatedQueries || []).map(i=>i.query).join('; ') || 'geen'}${angle}\nGoedgekeurde feiten:\n${facts.map(i=>`- ${i}`).join('\n')}\n\nBegin met twee of drie korte alinea’s. Gebruik vier tot zes duidelijke secties, korte alinea’s, relevante emoji alleen waar passend, en ten minste één concrete lijst of checklist. Geef praktisch DJ-advies vanuit vakkennis (perspective=true), zonder persoonlijke belevenissen te verzinnen. Geen prijzen, kortingen, algemene beschikbaarheid, pakketten, garanties, testimonials of verzonnen ervaring. Presenteer stockfoto’s nooit als eigen evenementen. Complete drive-in met professioneel geluid en licht is het uitgangspunt; bied geen DJ-only pakket aan en verzin geen uitzonderingen. Gebruik een korte uitnodigende ctaHeading en ctaSupporting. Stel ctaUrl in op https://www.djelvio.nl/contact. De publicatielaag maakt de offerteknop. De native Wix-titel is de enige H1.`;
}

export function createVertexGenerationClient({ projectId, accessTokenProvider, fetchImpl = fetch, defaults = vertexGenerationDefaults } = {}) {
  if (!projectId || typeof accessTokenProvider !== "function") throw new Error("VERTEX_GENERATION_AUTH_REQUIRED");
  return async ({ model = defaults.model, opportunity, maxOutputTokens = defaults.maxOutputTokens, rejectionCodes = [] }) => {
    const token = await accessTokenProvider();
    const endpoint = `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/locations/${defaults.location}/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetchImpl(endpoint, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, signal: AbortSignal.timeout(defaults.requestTimeoutMs),
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: promptFor(opportunity, opportunity.approvedBusinessFacts || []) + '\nGebruik voor ten minste één checklist het aparte bullets-veld van een sectie: twee tot zes concrete acties, elk maximaal 42 woorden. Zet de checklist niet als doorlopende alinea of als Markdown in een ander veld.' + (rejectionCodes.length ? `\nCorrigeer: ${rejectionCodes.join(', ')}.` : '') }] }], generationConfig: { responseMimeType: "application/json", responseSchema, temperature: defaults.temperature, maxOutputTokens } }),
    });
    if (!response.ok) throw new Error(`VERTEX_GENERATION_HTTP_${response.status}`);
    const payload = await response.json();
    const text = payload.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("");
    if (!text) throw new Error("VERTEX_GENERATION_EMPTY");
    const usage = payload.usageMetadata || {};
    const article = JSON.parse(text);
    if (article.title) article.h1 = article.title;
    return { article, usage: { inputTokens: Number(usage.promptTokenCount || 0), outputTokens: Number(usage.candidatesTokenCount || 0), estimatedUsd: estimateGenerationCost(usage, defaults) } };
  };
}

export function estimateGenerationCost(usage = {}, defaults = vertexGenerationDefaults) {
  return Number((((Number(usage.promptTokenCount || 0) * defaults.inputUsdPerMillionTokens) + (Number(usage.candidatesTokenCount || 0) * defaults.outputUsdPerMillionTokens)) / 1_000_000).toFixed(6));
}

export async function generateProductionArticle({ opportunity, approvedBusinessFacts, accessTokenProvider, projectId, fetchImpl, model = vertexGenerationDefaults.model, editorialGate } = {}) {
  const evidence = { id: opportunity.evidenceFactors?.[0]?.ref || opportunity.id };
  const input = { ...opportunity, evidence, approvedBusinessFacts };
  return generateArticle({ opportunity: input, client: createVertexGenerationClient({ projectId, accessTokenProvider, fetchImpl }), model, maxAttempts: 2,
    extraValidation: article => [...(editorialGate?.(article) || []), ...articlePlanFailures(article, input)] });
}

