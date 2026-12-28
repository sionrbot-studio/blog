import { markdownToMdast, type MdastNode } from 'satteri';

export function extractMarkdownTargets(markdown: string, mode: 'usage' | 'definitions' = 'usage') {
  const results: { target: string; isImage: boolean }[] = [];
  const definitions = new Map<string, string>();
  const references: { identifier: string; isImage: boolean }[] = [];

  function add(url: string, isImage: boolean) {
    const target = url.split(/[?#]/, 1)[0];
    if (target) results.push({ target, isImage });
  }

  function visit(node: MdastNode) {
    if (node.type === 'link' || node.type === 'image') {
      add(node.url, node.type === 'image');
    } else if (node.type === 'definition') {
      if (mode === 'definitions') add(node.url, false);
      else if (!definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    } else if (node.type === 'linkReference' || node.type === 'imageReference') {
      references.push({ identifier: node.identifier, isImage: node.type === 'imageReference' });
    }
    if ('children' in node) node.children.forEach(visit);
  }

  visit(markdownToMdast(markdown));
  for (const { identifier, isImage } of references) {
    const url = definitions.get(identifier);
    if (url) add(url, isImage);
  }
  return results;
}
