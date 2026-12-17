const TOKEN = "https://www.wixapis.com/oauth2/token";
const TOKEN_INFO = "https://www.wixapis.com/oauth2/token-info";
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

async function postJson(url, body, fetchImpl) {
  const response = await fetchImpl(url,{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(8000)});
  if (!response.ok) throw Error(`WIX_GROWTH_APP_AUTH_HTTP_${response.status}`);
  return response.json();
}

export async function verifiedWixGrowthAppToken({configuration,siteId,fetchImpl=fetch,now=new Date()}={}) {
  const {appId,appSecret,instanceId} = configuration || {};
  if (![appId,instanceId,siteId].every(uuid) || typeof appSecret!=="string" || appSecret.length<16 ||
      configuration.siteId!==siteId) throw Error("WIX_GROWTH_APP_CONFIG_INVALID");
  const {access_token: token}=await postJson(TOKEN,{
    grant_type:"client_credentials",client_id:appId,client_secret:appSecret,instance_id:instanceId,
  },fetchImpl);
  if (typeof token!=="string" || token.length<20) throw Error("WIX_GROWTH_APP_TOKEN_MISSING");
  const proof=await postJson(TOKEN_INFO,{token},fetchImpl);
  if (![true,"true"].includes(proof.active) || proof.subjectType!=="APP" ||
      proof.clientId!==appId || proof.instanceId!==instanceId || proof.siteId!==siteId ||
      !Number.isFinite(Number(proof.exp)) || Number(proof.exp)*1000 < now.getTime()+120_000) {
    throw Error("WIX_GROWTH_APP_SITE_UNVERIFIED");
  }
  return token;
}
