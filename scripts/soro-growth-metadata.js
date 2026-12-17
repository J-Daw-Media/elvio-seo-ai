// Operator lane for independently browser-attested item changes. No site publish.
import {readFile} from "node:fs/promises";
import {commercialPages} from "../src/soroGrowth.js";
import {beginStaticMetadata, confirmStaticMetadata, restoreStaticMetadata, wixStaticMetadataClient} from "../src/wixStaticGrowth.js";
import {FirestoreRestTransactionClient} from "../src/wixAttemptLedger.js";
import {FirestorePublisherStore} from "../src/publisherStore.js";

const [action, target, file, reference] = process.argv.slice(2);
const cloudToken = process.env.SORO2_CLOUD_AUTH;
const wixToken = process.env.SORO2_WIX_AUTH;
delete process.env.SORO2_CLOUD_AUTH;
delete process.env.SORO2_WIX_AUTH;
const page = commercialPages.find(p=>p.id===target);
if (!page || !wixToken || !file || !["preflight","apply","verify","rollback"].includes(action)) throw new Error("SORO_GROWTH_USAGE_INVALID");
const input = JSON.parse(await readFile(file,"utf8"));
const proof = input.pages?.find(p=>p.url==="https://www.djelvio.nl"+page.path);
if (!proof) throw new Error("SORO_GROWTH_PROOF_MISSING");
const client = wixStaticMetadataClient({credential:wixToken});
const store = cloudToken ? new FirestorePublisherStore({client:new FirestoreRestTransactionClient({projectId:"crm2026-497707",accessToken:cloudToken})}) : null;
try {
  if (action==="verify" || action==="rollback") {
    if (!store || !reference) throw new Error("SORO_GROWTH_REFERENCE_REQUIRED");
    const r=action==="verify" ? await confirmStaticMetadata({attemptId:reference,live:proof,store,client}) :
      await restoreStaticMetadata({attemptId:reference,live:proof,store,client,verifiedTechnicalDefect:input.verifiedTechnicalDefect===true});
    console.log(JSON.stringify(r));
  } else {
    const lastChangeAt=store ? (await store.get("growth_metadata_page_guard_v2",target))?.at : null;
    const r=await beginStaticMetadata({id:target,live:proof,client,store,lastChangeAt,
      baseline:input.baselines?.find(b=>b.path===page.path),allowWrite:action==="apply"});
    console.log(JSON.stringify({state:r.state,path:r.path,attemptId:r.attemptId,expected:r.expected?.title}));
  }
} catch(e) {
  console.error(/^WIX_GROWTH_[A-Z0-9_]+$|^SORO_GROWTH_[A-Z0-9_]+$/.test(e?.message||"")?e.message:"SORO_GROWTH_SCOPE_CHECK_FAILED");
  process.exitCode=1;
}
