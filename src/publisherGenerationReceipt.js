import { articleSchemaVersion } from "./autopilotGeneration.js";
import { sha256 } from "./identity.js";

export async function reuseOrGenerate({ store, opportunity, model, approvedBusinessFacts, generate, trialGenerationId = null } = {}) {
  const generationId = sha256({
    schema:articleSchemaVersion, model, topic:opportunity.stableArticleId, approvedBusinessFacts,
    intent:opportunity.searchIntent, audience:opportunity.audience, angle:opportunity.distinctiveAngle,
    focus:opportunity.focusContract, format:opportunity.practicalFormat,
    sources:opportunity.evidenceFactors?.filter(f=>!["site_content_gap","distinct_editorial_value"].includes(f.type)),
    guidance:opportunity.editorialBrief, links:opportunity.suggestedInternalLinks,
  });
  const collection = "publisher_generation_receipts_v1";
  const hold = code => ({generationId, article:null, usage:null, validation:{passed:false,errors:[code]}});
  if (trialGenerationId && (!/^[a-f0-9]{64}$/.test(trialGenerationId) || trialGenerationId !== generationId)) return hold("trial_generation_inputs_changed");
  if (trialGenerationId) {
    const saved = await store.get(collection, `${generationId}:result`);
    if (!saved?.result?.validation?.passed) return hold("trial_verified_generation_missing");
    return {...saved.result,generationId,usage:null,reused:true};
  }
  const reservation = await store.create(collection,`${generationId}:reservation`,{generationId, schema:articleSchemaVersion, stableArticleId:opportunity.stableArticleId});
  if (!reservation.created) {
    const saved = await store.get(collection,`${generationId}:result`);
    return saved ? {...saved.result,generationId,usage:null,reused:true} : hold("generation_already_reserved_unreconciled");
  }
  const generated = await generate();
  const result = {...generated, article:generated?.validation?.passed ? generated.article : null};
  await store.create(collection,`${generationId}:result`,{generationId,schema:articleSchemaVersion,stableArticleId:opportunity.stableArticleId,result});
  return {...result,generationId,reused:false};
}
