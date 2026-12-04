import test from 'node:test';
import assert from 'node:assert/strict';
import { assertEditorialRoundTrip, richFacts } from '../src/editorialRicos.js';
import { bodyFontFacts, soroBodyTypography, withSoroBodyTypography } from '../src/soroBodyTypography.js';

const text = (value, decorations = []) => ({ type:'TEXT', textData:{text:value,decorations} });
const bold = { type:'BOLD', fontWeightValue:700 };
const link = { type:'LINK', linkData:{link:{url:'https://www.djelvio.nl/contact'}} };
const heading = {type:'HEADING',id:'h',nodes:[text('Hoofdstuk',[bold])],headingData:{level:2}};
const paragraph = { type:'PARAGRAPH',id:'p',nodes:[text('Eén alinea. ',[bold]),text('Meer informatie',[link])],
  paragraphData:{textStyle:{textAlignment:'CENTER',lineHeight:'1.5'}} };
const block = (type,id)=>({type,id,nodes:[{type:'LIST_ITEM',id:id+'-item',nodes:[{...paragraph,id:id+'-p'}]}]});
const hero = {type:'IMAGE',id:'hero',nodes:[],imageData:{image:{src:{id:'safe'},width:1200,height:675},altText:'Approved'}};
const cta = {type:'BUTTON',id:'cta',nodes:[],buttonData:{type:'LINK',text:'Vraag een offerte aan',link:{url:'/contact'},styles:{backgroundColor:'#E62214',buttonSize:'LARGE'}}};
const article = { nodes:[hero,heading,paragraph,block('BULLETED_LIST','bullets'),block('ORDERED_LIST','checklist'),cta] };

test('only paragraphs and list paragraphs receive the closest legible integer to the 25% target', () => {
  const before=structuredClone(article), actual=withSoroBodyTypography(article);
  assert.deepEqual(article,before);
  assert.equal(soroBodyTypography.targetPx,0.75*soroBodyTypography.baselinePx);
  assert.equal(soroBodyTypography.fontPx,14);
  assert.deepEqual(richFacts(actual),richFacts(before));
  assert.deepEqual(actual.nodes[0],hero);
  assert.deepEqual(actual.nodes[1],heading);
  assert.deepEqual(actual.nodes.at(-1),cta);
  assert.equal(actual.nodes[2].paragraphData.textStyle.textAlignment,'CENTER');
  const facts=bodyFontFacts(actual);
  assert.equal(facts.length,3);
  for (const fact of facts) {
    assert.equal(fact.lineHeight,"1.5");
    for (const styles of fact.textStyles) assert.deepEqual(styles,[{unit:"PX",value:14}]);
  }
  assert.deepEqual(withSoroBodyTypography(actual),actual);
});

test('native readback must preserve font-size decorations in addition to content', () => {
  const expected=withSoroBodyTypography(article), incorrect=structuredClone(expected);
  incorrect.nodes[2].nodes[0].textData.decorations = [bold];
  assert.doesNotThrow(()=>assertEditorialRoundTrip(structuredClone(expected),expected));
  assert.throws(()=>assertEditorialRoundTrip(incorrect,expected),/BODY_TYPOGRAPHY_ROUNDTRIP_MISMATCH/);
});
