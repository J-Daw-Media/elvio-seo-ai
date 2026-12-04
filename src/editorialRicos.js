import { sha256 } from './identity.js';
import { bodyFontFacts, withSoroBodyTypography } from './soroBodyTypography.js';

export const bookingUrl = 'https://www.djelvio.nl/contact';
export const bookingButton = 'Vraag een offerte aan';
const clean = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
const words = value => clean(value).split(/\s+/u).filter(Boolean).length;
const paragraphs = section => Array.isArray(section?.paragraphs) ? section.paragraphs : [];

export function editorialFailures(article) {
  if (!article || !Array.isArray(article.sections)) return ['editorial_structure_missing'];
  const problems = [];
  const { intro, sections, ctaHeading, ctaSupporting } = article;
  if (!Array.isArray(intro) || intro.length < 1 || intro.length > 3 || intro.some(p => words(p) < 8)) problems.push('editorial_intro');
  if (sections.length < 3 || sections.length > 7 || sections.some(s => !clean(s?.heading) || !paragraphs(s).length)) problems.push('editorial_sections');
  const allParagraphs = [...(Array.isArray(intro) ? intro : []), ...sections.flatMap(paragraphs)];
  if (allParagraphs.some(p => words(p) === 0 || words(p) > 85 || /^\s*(?:[-*•]\s|\d+[.)]\s)/m.test(String(p))) ||
      allParagraphs.length < 4 || allParagraphs.reduce((sum,p)=>sum+words(p),0) < 100) problems.push('editorial_paragraph_readability');
  if (new Set(sections.map(s => clean(s?.heading).toLowerCase())).size !== sections.length || new Set(allParagraphs.map(p => clean(p).toLowerCase())).size !== allParagraphs.length) problems.push('editorial_repetition');
  const lists = sections.map(s => s?.bullets).filter(list => Array.isArray(list) && list.length);
  if (lists.some(l => l.length < 2 || l.length > 6 || l.some(p => typeof p !== 'string' || !words(p) || words(p) > 42) ||
      new Set(l.map(p=>clean(p).toLowerCase())).size !== l.length)) problems.push('editorial_scannability');
  if (!sections.some(s => s?.perspective === true && paragraphs(s).some(p => /\bik\s+(?:(?:als dj|vooraf|meestal|liever|eerst)\s+)?(?:let|kijk|luister|vraag|test|check|wacht|kies|spreek|stem|houd|pas|plan|bouw|maak|zet|begin|controleer|bespreek|beoordeel|gebruik|markeer)\b/i.test(p)))) problems.push('editorial_dj_perspective');
  if (words(ctaHeading) < 3 || words(ctaHeading) > 14 || words(ctaSupporting) < 9 || words(ctaSupporting) > 48 || article.ctaUrl !== bookingUrl) problems.push('editorial_booking_cta');
  const copy = [article.title, article.seoTitle, article.seoDescription, article.excerpt, ctaHeading, ctaSupporting, ...allParagraphs, ...sections.flatMap(s=>[s?.heading,s?.listHeading,...(Array.isArray(s?.bullets)?s.bullets:[])])].map(clean).join(' ');
  if (/\b(?:(?:vraagt om|vereist|je hebt|je moet)\b[^.!?]{0,80}\bdraadloze?\b[^.!?]{0,30}\b(?:microfoon|mic)|draadloze?\b[^.!?]{0,30}\b(?:microfoon|mic)\b[^.!?]{0,32}\b(?:is nodig|is vereist|is verplicht|nodig heb))\b/i.test(copy)) problems.push('editorial_unverified_equipment_requirement');
  if (/€|\b\d+[,.]?\d*\s*(?:euro|EUR|dB|decibel|watt|volt)\b|\b(?:vanafprijs|kortingscode|gegarandeerd|garanderen|vlekkelo(?:os|ze)|moeitelo(?:os|ze))\b|\b(dj\s*[-– ]?only|zonder (?:geluid|licht) boeken)\b|\b(?:ik heb|ik draaide|ik mocht)\b[^.!?]{0,60}\b(?:klanten|bruiloften|feesten|gedraaid)\b|\b(?:altijd inbegrepen|altijd beschikbaar|binnen (?:een uur|\d+ minuten) een offerte)\b/i.test(copy)) problems.push('editorial_unsupported_commercial_or_experience_claim');
  return problems;
}

export function buildEditorialRicos(article, hero) {
  const failures = editorialFailures(article);
  if (failures.length) throw new Error(`EDITORIAL_RICOS_INVALID:${failures[0]}`);
  if (!hero?.id || !Number.isInteger(hero.width) || !Number.isInteger(hero.height) || !clean(hero.altText) || hero.width < 900 || hero.width / hero.height < 1.25 || hero.width / hero.height > 2.5) throw new Error('EDITORIAL_HERO_INVALID');
  let next = 0;
  const id = () => `soro${(++next).toString(36).padStart(4,'0')}`;
  const text = (value,bold=false) => ({ type:'TEXT', id:'', nodes:[], textData:{text:clean(value), decorations:bold?[{type:'BOLD',fontWeightValue:700}]:[]} });
  const paragraph = (value='', alignment='AUTO') => ({type:'PARAGRAPH',id:id(),nodes:value?[text(value)]:[],paragraphData:{textStyle:{textAlignment:alignment}}});
  const heading = (value,level,alignment='AUTO') => ({type:'HEADING',id:id(),nodes:[text(value,true)],headingData:{level,textStyle:{textAlignment:alignment}}});
  const list = values => ({type:'BULLETED_LIST',id:id(),nodes:values.map(value=>({type:'LIST_ITEM',id:id(),nodes:[paragraph(value)]})),bulletedListData:{indentation:0}});
  const nodes=[{type:'IMAGE',id:id(),nodes:[],imageData:{containerData:{width:{size:'CONTENT'},alignment:'CENTER',textWrap:true},image:{src:{id:hero.id},width:hero.width,height:hero.height},altText:hero.altText}}, paragraph(), ...article.intro.map(p=>paragraph(p))];
  for (const section of article.sections) {
    nodes.push(paragraph(), heading(section.heading,2), ...paragraphs(section).map(p=>paragraph(p)));
    if (section.bullets?.length) {
      if (section.listHeading) nodes.push(heading(section.listHeading,3));
      nodes.push(list(section.bullets));
    }
  }
  nodes.push(paragraph(),heading(article.ctaHeading,2,'CENTER'),paragraph(article.ctaSupporting,'CENTER'),{
    type:'BUTTON',id:id(),nodes:[],buttonData:{containerData:{width:{size:'ORIGINAL'},alignment:'CENTER',textWrap:true},type:'LINK',
      styles:{borderRadius:30,borderColor:'#E62214',textColor:'#FFFFFF',textColorHover:'#E62214',backgroundColor:'#E62214',backgroundColorHover:'#FFFFFF',buttonSize:'LARGE'},
      text:bookingButton,link:{url:'/contact',target:'SELF'}},
  });
  return withSoroBodyTypography({nodes});
}

export function richFacts(richContent) {
  const convert = node => ({
    type:node.type,
    ...((node.nodes||[]).length ? {nodes:node.nodes.map(convert)} : {}),
    ...(node.headingData ? {level:node.headingData.level} : {}),
    ...(node.textData ? {text:node.textData.text, bold:node.textData.decorations?.some(d=>d.type==='BOLD')===true} : {}),
    ...(node.imageData ? {image:node.imageData.image?.src?.id, alt:node.imageData.altText??null} : {}),
    ...(node.buttonData ? {button:node.buttonData.text,destination:new URL(node.buttonData.link?.url || '/',bookingUrl).href,color:node.buttonData.styles?.backgroundColor?.toUpperCase()} : {}),
  });
  return (richContent?.nodes || []).map(convert);
}
export function assertEditorialRoundTrip(actual, expected) {
  if (sha256(richFacts(actual)) !== sha256(richFacts(expected))) throw new Error('WIX_EDITORIAL_RICOS_ROUNDTRIP_MISMATCH');
  if (sha256(bodyFontFacts(actual)) !== sha256(bodyFontFacts(expected))) throw new Error('WIX_EDITORIAL_BODY_TYPOGRAPHY_ROUNDTRIP_MISMATCH');
}
