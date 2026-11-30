import { text } from 'node:stream/consumers';
import { sha256 } from '../src/identity.js';
import { assertEditorialRoundTrip, bookingButton, bookingUrl, buildEditorialRicos } from '../src/editorialRicos.js';
import { internationalWeddingEditorial as article } from '../src/internationalWeddingEditorial.js';
import { FirestoreRestTransactionClient } from '../src/wixAttemptLedger.js';
import { FirestorePublisherStore } from '../src/publisherStore.js';
import { verifyPublicArticle } from '../src/publicPageVerification.js';

const id='cf13a806-22ee-43c2-bb29-c362132bf325';
const site='fe9762c6-cdbd-404c-ba42-c2b834b052e2';
const slug='muziek-voor-een-internationale-bruiloft-zo-verbind-je-alle-gasten';
const url=`https://www.djelvio.nl/post/${slug}`;
const correction='2026-11-30-international-wedding-native-editorial-v1';
const {credential,accessToken}=JSON.parse(await text(process.stdin));
if (!credential || !accessToken) throw new Error('EDITORIAL_CREDENTIAL_NOT_AVAILABLE');
const expectedBefore=process.argv.find(a=>a.startsWith('--expect-before='))?.split('=')[1];
const apply=process.argv.includes('--apply');
const base='https://www.wixapis.com/blog/v3';
const headers={authorization:credential,'wix-site-id':site,'content-type':'application/json'};
async function req(path,method='GET',body){
  const res=await fetch(base+path,{method,headers,signal:AbortSignal.timeout(20000),...(body?{body:JSON.stringify(body)}:{})});
  if(!res.ok) throw new Error(`EDITORIAL_WIX_${method}_HTTP_${res.status}`);
  return res.json();
}
const readDraft=async()=> (await req(`/draft-posts/${id}?fieldsets=RICH_CONTENT&fieldsets=URL`)).draftPost;
const readPost=async()=> (await req(`/posts/${id}?fieldsets=RICH_CONTENT&fieldsets=URL&fieldsets=SEO`)).post;
const input = d=>({id:d.id,title:d.title,seoSlug:d.seoSlug||d.slug,memberId:d.memberId,excerpt:d.excerpt,seoData:d.seoData,media:d.media,richContent:d.richContent});
const [current,live]=await Promise.all([readDraft(),readPost()]);
const first=live?.firstPublishedDate;
if(current?.id!==id || live?.id!==id || current.status!=='PUBLISHED' || !first || live.hasUnpublishedChanges || (live.slug||live.seoSlug)!==slug || input(current).seoSlug!==slug) throw new Error('EDITORIAL_EXISTING_POST_IDENTITY_OR_PENDING_EDIT_MISMATCH');
const saved=input(current);
const hero=saved.media?.wixMedia?.image;
if(hero?.id!=='c486ef_d3b89118f33846c9ab227cc49cae1be0~mv2.jpg' || !saved.media.altText || !saved.seoData?.tags?.some(t=>t.type==='title') || !saved.memberId) throw new Error('EDITORIAL_ORIGINAL_IMAGE_OR_SEO_MISMATCH');
const proposed={...saved,richContent:buildEditorialRicos(article,{id:hero.id,width:hero.width,height:hero.height,altText:saved.media.altText})};
const before=sha256(saved);
const legacyH2=live.richContent?.nodes?.filter(n=>n.type==='HEADING').length;
const preview={postId:id,slug,firstPublishedDate:first,before,after:sha256(proposed),legacyH2,afterTypes:proposed.richContent.nodes.reduce((acc,n)=>({...acc,[n.type]:(acc[n.type]||0)+1}),{})};
if (!apply) { console.log(JSON.stringify({mutation:false,...preview})); process.exit(0); }
if (expectedBefore!==before) throw new Error('EDITORIAL_BEFORE_FINGERPRINT_DRIFT');
const store=new FirestorePublisherStore({client:new FirestoreRestTransactionClient({projectId:'crm2026-497707',accessToken})});
const collection='editorial_corrections_v1';
const reserve=await store.create(collection,correction,{postId:id,url,firstPublishedDate:first,beforeChecksum:before,before:saved,afterChecksum:preview.after,alreadyPublished:true,quotaConsumed:0});
if(!reserve.created) { console.log(JSON.stringify({mutation:false,alreadyReserved:true,...preview})); process.exit(0); }
const append=(state,data={})=>store.create(collection,`${correction}:${state}`,{postId:id,state,at:new Date().toISOString(),...data});
let phase='reserved';
try {
  await append('patch_started'); phase='patch_started';
  const updated=await req(`/draft-posts/${id}`,'PATCH',{draftPost:proposed,action:'UPDATE',fieldsets:['RICH_CONTENT','URL']});
  if(updated.draftPost?.id!==id) throw new Error('EDITORIAL_PATCH_IDENTITY_UNCERTAIN');
  const next=await readDraft();
  assertEditorialRoundTrip(next?.richContent,proposed.richContent);
  if(next?.id!==id || input(next).seoSlug!==slug || next.title!==saved.title || next.memberId!==saved.memberId || sha256(next.seoData)!==sha256(saved.seoData)) throw new Error('EDITORIAL_DRAFT_METADATA_DRIFT');
  await append('draft_verified');
  await append('publish_started'); phase='publish_started';
  if((await req(`/draft-posts/${id}/publish`,'POST',{})).postId!==id) throw new Error('EDITORIAL_PUBLISH_IDENTITY_UNCERTAIN');
  const seoTitle=saved.seoData.tags.find(t=>t.type==='title').children;
  const expected={seoTitle,h1:saved.title,h1Count:1,canonicalUrl:url,ctaUrl:bookingUrl,imageIdentity:hero.id,editorial:{button:bookingButton,alt:saved.media.altText}};
  let check=null;
  for(let i=0;i<5;i++) {
    check=await verifyPublicArticle({url,expected}).catch(()=>null);
    if(check?.verified) break;
    if(i<4) await new Promise(r=>setTimeout(r,3000*(i+1)));
  }
  const publicPost=await readPost();
  if (publicPost?.id!==id || publicPost.firstPublishedDate!==first || (publicPost.slug||publicPost.seoSlug)!==slug) throw new Error('EDITORIAL_PUBLIC_IDENTITY_OR_HISTORY_CHANGED');
  assertEditorialRoundTrip(publicPost.richContent,proposed.richContent);
  if(!check?.verified) throw Object.assign(new Error('EDITORIAL_RENDER_VERIFICATION_FAILED'),{checks:check?.checks});
  await append('public_verified',{beforeChecksum:before,afterChecksum:preview.after,checks:check.checks,publicationSlotConsumed:false});
  console.log(JSON.stringify({mutation:true,quotaConsumed:0,...preview,checks:check.checks}));
} catch(e) {
  await append('quarantined',{phase,code:/^[A-Z0-9_:]+$/.test(e.message)?e.message:'EDITORIAL_SANITIZED_FAILURE',checks:e.checks??null});
  console.error(JSON.stringify({phase,code:/^[A-Z0-9_:]+$/.test(e.message)?e.message:'EDITORIAL_SANITIZED_FAILURE',checks:e.checks??null,retry:false}));
  process.exitCode=1;
}
