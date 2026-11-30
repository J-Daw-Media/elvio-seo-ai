export async function verifyPublicArticle({ url, expected, fetchImpl = fetch } = {}) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !["www.djelvio.nl", "djelvio.nl"].includes(parsed.hostname)) throw new Error("PUBLIC_ARTICLE_HOST_INVALID");
  const response = await fetchImpl(url, { method: "GET", redirect: "follow" });
  if (!response.ok) throw new Error(`PUBLIC_ARTICLE_HTTP_${response.status}`);
  const html = await response.text();
  const robotsDirectives = [
    ...[...html.matchAll(/<meta\b[^>]*\bname=["'](?:robots|googlebot)["'][^>]*>/gi)].map(([tag]) => tag),
    response.headers?.get?.("x-robots-tag") || "",
  ].join(" ");
  const h1Count = (html.match(/<h1\b/gi) || []).length;
  const checks = {
    title: html.includes(`<title>${expected.seoTitle}</title>`),
    canonical: html.includes(`rel="canonical"`) && html.includes(expected.canonicalUrl),
    h1: html.includes(`<h1`) && html.includes(expected.h1) && (expected.h1Count == null || h1Count === expected.h1Count),
    cta: html.includes(expected.ctaUrl),
    image: html.includes(expected.imageIdentity),
    indexable: !/\bnoindex\b/i.test(robotsDirectives),
  };
  if (expected.editorial) {
    const visible = html.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi,'');
    const afterTitle=visible.slice(visible.search(/<\/h1>/i)+5);
    const contact=Array.from(afterTitle.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)).find(([,attrs,body])=>
      attrs.includes('data-hook="button-viewer') && (attrs.includes(`href="${expected.ctaUrl}"`) || attrs.includes('href="/contact"')) && body.replace(/<[^>]+>/g,'').trim()===expected.editorial.button);
    const beforeButton=contact ? afterTitle.slice(0,contact.index) : '';
    const beforeSection=beforeButton.split(/<h[23]\b/i)[0];
    checks.inlineHero=Array.from(beforeSection.matchAll(/<img\b[^>]*>/gi)).some(([tag])=>tag.includes(expected.imageIdentity)&&tag.includes(`alt="${expected.editorial.alt.replaceAll('&','&amp;').replaceAll('"','&quot;')}"`));
    checks.nativeList=expected.editorial.nativeListRequired === false || (/<(?:ul|ol)\b/i.test(beforeButton) && /<li\b/i.test(beforeButton));
    checks.bookingButton=Boolean(contact);
    checks.editorialHierarchy=/<h2\b/i.test(beforeButton);
  }
  return { verified: Object.values(checks).every(Boolean), checks, h1Count, url: response.url || url };
}
