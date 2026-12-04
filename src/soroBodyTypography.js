// Native Wix Blog Ricos text decorations. This operates only on the rich
// content supplied for a SORO post, not on the site's Blog template.
const baselinePx = 18;
// Blog's actual edit endpoint accepts integer px only. Round the exact
// 13.5 px target up, rather than making small text harder to read.
export const soroBodyTypography = Object.freeze({ baselinePx, targetPx: baselinePx * 0.75, fontPx: Math.ceil(baselinePx * 0.75) });
const lists = new Set(["BULLETED_LIST", "ORDERED_LIST", "TASK_LIST", "LIST_ITEM", "TASK_ITEM"]);

export function withSoroBodyTypography(document) {
  if (!Array.isArray(document?.nodes)) throw new TypeError("SORO_BODY_TYPOGRAPHY_INVALID_RICOS");
  function visit(node, inBodyParagraph = false) {
    if (node.type === "TEXT" && inBodyParagraph && node.textData?.text) {
      const { decorations = [], ...textData } = node.textData;
      return { ...node, textData: { ...textData, decorations: [
        ...decorations.filter(d => d.type !== "FONT_SIZE"),
        { type: "FONT_SIZE", fontSizeData: { unit: "PX", value: soroBodyTypography.fontPx } },
      ] } };
    }
    if (node.type === "PARAGRAPH") {
      return { ...node, nodes: (node.nodes ?? []).map(child => visit(child, true)) };
    }
    if (lists.has(node.type)) return { ...node, nodes: (node.nodes ?? []).map(child => visit(child)) };
    return node;
  }
  return { ...document, nodes: document.nodes.map(node => visit(node)) };
}

export function bodyFontFacts(document) {
  const facts = [];
  function visit(node) {
    if (node.type === "PARAGRAPH") {
      facts.push({
        lineHeight: node.paragraphData?.textStyle?.lineHeight ?? null,
        textStyles: (node.nodes ?? []).filter(n => n.type === "TEXT" && n.textData?.text).map(n =>
          (n.textData.decorations ?? []).filter(d => d.type === "FONT_SIZE").map(d => d.fontSizeData ?? null)),
      });
    } else if (lists.has(node.type)) for (const child of node.nodes ?? []) visit(child);
  }
  for (const node of document?.nodes ?? []) visit(node);
  return facts;
}
