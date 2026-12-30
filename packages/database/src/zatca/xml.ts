/**
 * A canonical (C14N) XML writer for the documents we generate ourselves: paired
 * empty tags, no whitespace between elements, namespace declarations first and
 * then attributes in name order.
 *
 * ponytail: prefixed attributes (ordered by namespace URI in C14N) and
 * namespace declarations below the root are not handled; UBL invoices have none.
 */
export type XmlNode = {
  name: string;
  content: string | XmlNode[];
  attributes: Record<string, string>;
};

export function el(name: string, content: string | XmlNode[], attributes: Record<string, string> = {}): XmlNode {
  return { name, content, attributes };
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "\t": "&#x9;",
  "\n": "&#xA;",
  "\r": "&#xD;",
};
const escape = (value: string, characters: RegExp): string => value.replace(characters, (c) => ESCAPES[c]!);

const isNamespace = (name: string): boolean => name === "xmlns" || name.startsWith("xmlns:");

function compareAttributes([a]: [string, string], [b]: [string, string]): number {
  if (isNamespace(a) !== isNamespace(b)) return isNamespace(a) ? -1 : 1;
  // Code-point order, not locale order; "xmlns" sorts before "xmlns:p".
  return a < b ? -1 : 1;
}

export function serialize(node: XmlNode): string {
  const attributes = Object.entries(node.attributes)
    .sort(compareAttributes)
    .map(([name, value]) => ` ${name}="${escape(value, /[&<"\t\n\r]/g)}"`)
    .join("");
  const content =
    typeof node.content === "string" ? escape(node.content, /[&<>\r]/g) : node.content.map(serialize).join("");
  return `<${node.name}${attributes}>${content}</${node.name}>`;
}
