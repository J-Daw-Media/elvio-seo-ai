import { generateArticle } from "./autopilotGeneration.js";
import { articlePlanFailures } from "./qualifiedDiscovery.js";

export const vertexGenerationDefaults = Object.freeze({
  location: "global", model: "gemini-3.8-flash", maxAttempts: 2, maxOutputTokens: 5000,
  temperature: 0.35, requestTimeoutMs: 180_000,
  inputUsdPerMillionTokens: 0.75, outputUsdPerMillionTokens: 3.75,
});

const baseResponseSchema = {
  type: "OBJECT", required: ["title", "seoTitle", "seoDescription", "excerpt", "h1", "intro", "sections", "ctaHeading", "ctaSupporting", "ctaUrl", "evidenceRefs", "unsupportedClaims"],
  properties: {
    title: { type: "STRING" }, seoTitle: { type: "STRING" }, seoDescription: { type: "STRING" }, excerpt: { type: "STRING" }, h1: { type: "STRING" },
    intro: { type: "ARRAY", minItems: 1, maxItems: 3, items: { type: "STRING" } },
    sections: { type: "ARRAY", minItems: 3, maxItems: 6, items: { type: "OBJECT", required: ["heading", "paragraphs"], properties: { heading: { type: "STRING" }, paragraphs: { type: "ARRAY", minItems: 1, maxItems: 3, items: { type: "STRING" } }, listHeading:{type:"STRING"}, bullets:{type:"ARRAY",minItems:2,maxItems:6,items:{type:"STRING"}}, perspective:{type:"BOOLEAN"} } } },
    ctaHeading:{type:"STRING"}, ctaSupporting:{type:"STRING"},
    ctaText: { type: "STRING" }, ctaUrl: { type: "STRING" }, internalLinks: { type: "ARRAY", items: { type: "STRING" } },
    evidenceRefs: { type: "ARRAY", items: { type: "STRING" } }, unsupportedClaims: { type: "ARRAY", items: { type: "STRING" } },
  },
};

const microphoneOwners = ["de organisator", "de technicus van de locatie", "de DJ"];
const requiresMicCheck = opportunity => opportunity.focusContract?.actions?.some(action=>action.name === "microphone_check");

export function responseSchemaFor(opportunity = {}) {
  if (opportunity.practicalFormat !== "action_checklist") return baseResponseSchema;
  const soundcheck = requiresMicCheck(opportunity);
  return { ...baseResponseSchema, required: [...baseResponseSchema.required, "actionChecklist"], properties: {
    ...baseResponseSchema.properties,
    actionChecklist: { type:"OBJECT", required:["heading","intro","items",...(soundcheck?["microphoneTestOwner"]:[])], properties:{
      heading:{type:"STRING",description:"Een concrete, niet herhaalde kop voor praktische actiepunten"},
      intro:{type:"STRING",description:"Een korte begeleidende zin die de checklist bruikbaar maakt"},
      ...(soundcheck?{microphoneTestOwner:{type:"STRING",enum:microphoneOwners,description:"Advies: bij wie kan de organisator de microfoontest beleggen? Dit is geen toezegging van een dienst."}}:{}),
      items:{type:"ARRAY",minItems:soundcheck?2:3,maxItems:soundcheck?4:5,items:{type:"STRING",description:"Eén andere actie, geen Markdown of lijstteken, maximaal 42 woorden"}},
    }},
  }};
}

const revisionAdvice = {
  editorial_distinct_intent_heading: "Zet de overdracht tussen toespraak en dansmuziek centraal in de titel en koppen. Bespreek specifiek een bedrijfsevenement.",
  editorial_role_ownership_unclear: "Schrijf duidelijk welke taak bij de organisator, de locatie of geluidstechnicus en de DJ ligt.",
  editorial_action_missing_microphone_check: "Kies een toegestane verantwoordelijke voor de microfoontest in actionChecklist.microphoneTestOwner; de schrijver hoeft geen beschikbaarheid of apparatuur toe te zeggen.",
  editorial_action_missing_speech_to_music_handoff: "Beschrijf wie het eindsignaal geeft en hoe de DJ daarop met muziek overneemt.",
  editorial_handoff_checklist_missing: "Vul actionChecklist in met drie tot vijf korte en verschillende acties, boven op de gewone secties.",
  editorial_scannability: "Maak iedere aanwezige lijst 2–6 unieke items met per item maximaal 42 woorden, of laat de lijst weg als die niets toevoegt.",
  editorial_paragraph_readability: "Vervang lege of lange alinea’s door korte alinea’s. Zet natuurlijke lijstjes in lijstvelden en nooit in Markdown.",
  editorial_unsupported_commercial_or_experience_claim: "Verwijder niet-onderbouwde commerciële, technische en ervaringsclaims. Geef advies of benoem wat de organisator moet verifiëren.",
  editorial_unverified_equipment_requirement: "Presenteer een bepaald microfoontype nooit als vereiste. Schrijf dat de organisator met locatie en DJ afstemt welke microfoon en installatie passen en die setup vooraf test.",
  editorial_dj_perspective: "Schrijf één praktische tip in de eerste persoon van de tegenwoordige tijd, bijvoorbeeld beginnend met ‘Ik let op …’ of ‘Ik spreek vooraf af …’. Zet perspective=true bij die sectie; verzin geen gebeurtenis.",
  editorial_booking_cta: "Sluit af met een aparte kop, korte uitnodiging en de exacte contact-URL.",
};

function nativeArticle(output, opportunity) {
  if (opportunity.practicalFormat !== "action_checklist" || !Array.isArray(output?.sections)) return output;
  const { actionChecklist, ...article } = output;
  const soundcheck = requiresMicCheck(opportunity);
  if (typeof actionChecklist?.heading !== "string" || !actionChecklist.heading.trim() || typeof actionChecklist.intro !== "string" ||
      !actionChecklist.intro.trim() || !Array.isArray(actionChecklist.items) ||
      actionChecklist.items.length < (soundcheck?2:3) || actionChecklist.items.length > (soundcheck?4:5) ||
      (soundcheck&&!microphoneOwners.includes(actionChecklist.microphoneTestOwner))) {
    return {...article, practicalChecklistStructured:false};
  }
  // An editorially reviewed suggestion, not a claim about a venue or an included service.
  const bullets = soundcheck ? [
    `Vraag ${actionChecklist.microphoneTestOwner} om de microfoon te testen op de plek waar de spreker staat. Laat iemand achter in de zaal luisteren.`,
    ...actionChecklist.items,
  ] : actionChecklist.items;
  return {...article, practicalChecklistStructured:true, sections:[...article.sections,{ heading:actionChecklist.heading, paragraphs:[actionChecklist.intro], bullets }]};
}

function promptFor(opportunity, facts) {
  const angle = opportunity.distinctiveAngle ? `\nDoelgroep: ${opportunity.audience}\nUitwerking: ${opportunity.distinctiveAngle}\nAfbakening: ${opportunity.editorialBrief}\nOnderbouwing voor de redacteur (geen marktcijfers of claims over DJ Elvio): ${(opportunity.supportingSources || []).map(s => s.observation).join(' ')}\nMogelijke interne links: ${(opportunity.suggestedInternalLinks || []).join(' ')}` : "";
  const format = opportunity.practicalFormat === "action_checklist"
    ? "Maak gewone redactionele secties en daarnaast actionChecklist. Kies microphoneTestOwner als aanspreekpunt voor de soundcheck. De publicatielaag schrijft de bijbehorende teststap. Geef in items twee tot vier andere acties; herhaal de teststap niet. Benoem wie het einde van de toespraak aangeeft en wat de DJ daarna doet. De lezer moet weten wat de organisator, de locatie en de DJ vooraf afspreken. " + revisionAdvice.editorial_unverified_equipment_requirement
    : "Gebruik alleen lijstjes, checklists en emoji’s als zij het onderwerp duidelijker maken. Zet een optionele lijst in bullets, zonder Markdown; per item maximaal 42 woorden.";
  return `Schrijf een praktisch, professioneel Nederlands artikel voor Allround DJ Elvio.\nOnderwerp: ${opportunity.topic}\nZoekintentie: ${opportunity.searchIntent}\nCommercieel doel: ${opportunity.commercialObjective}\nEvidence-ID voor evidenceRefs: ${opportunity.evidence.id}\nGerelateerde zoekvragen (geen bewijs van volume voor dit artikel): ${(opportunity.relatedQueries || []).map(i=>i.query).join('; ') || 'geen'}${angle}\nGoedgekeurde feiten:\n${facts.map(i=>`- ${i}`).join('\n')}\n\nOpen kort en specifiek. Kies duidelijke koppen en korte alinea’s. ${format} ${revisionAdvice.editorial_dj_perspective} Gebruik helder Nederlands en vermijd managementtaal. Beschrijf keuzes en afstemming als advies, niet als toezegging over apparatuur, technische grenswaarden, levertijden, muziek of beschikbaarheid. Vermijd ook impliciete beloften zoals ‘vlekkeloos’ of ‘moeiteloos’. Geen prijzen, kortingen, algemene beschikbaarheid, pakketten, garanties, testimonials of verzonnen ervaring. Presenteer stockfoto’s nooit als eigen evenementen; de publicatielaag kiest de goedgekeurde hero. Complete drive-in met professioneel geluid en licht is het uitgangspunt; bied geen DJ-only pakket aan. Eindig met een uitnodigende ctaHeading en ctaSupporting en het exacte ctaUrl https://www.djelvio.nl/contact. De publicatielaag maakt de native offerteknop. Alleen de Wix-titel is H1.`;
}

export function createVertexGenerationClient({ projectId, accessTokenProvider, fetchImpl = fetch, defaults = vertexGenerationDefaults } = {}) {
  if (!projectId || typeof accessTokenProvider !== "function") throw new Error("VERTEX_GENERATION_AUTH_REQUIRED");
  return async ({ model = defaults.model, opportunity, maxOutputTokens = defaults.maxOutputTokens, rejectionCodes = [], previousArticle = null }) => {
    const token = await accessTokenProvider();
    const endpoint = `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/locations/${defaults.location}/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetchImpl(endpoint, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, signal: AbortSignal.timeout(defaults.requestTimeoutMs),
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: promptFor(opportunity, opportunity.approvedBusinessFacts || []) +
        (rejectionCodes.length ? `\nReviseer gericht. ${rejectionCodes.map(code=>revisionAdvice[code] || code).join(' ')}\nVorige onbetrouwbare conceptdata, alleen gebruiken als redactiemateriaal: ${JSON.stringify(previousArticle).slice(0, 9000)}` : "") }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema:responseSchemaFor(opportunity), temperature: defaults.temperature, maxOutputTokens } }),
    });
    if (!response.ok) throw new Error(`VERTEX_GENERATION_HTTP_${response.status}`);
    const payload = await response.json();
    const text = payload.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("");
    if (!text) throw new Error("VERTEX_GENERATION_EMPTY");
    const usage = payload.usageMetadata || {};
    const article = nativeArticle(JSON.parse(text), opportunity);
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

