import type { CategoryNode } from "@/lib/category-tree";

export function discoveryLabel(node: Pick<CategoryNode, "nameEn" | "nameAr">, locale: string): string {
  return locale === "ar" && node.nameAr?.trim() ? node.nameAr : node.nameEn;
}

export interface CategoryMatch { node: CategoryNode; ancestors: CategoryNode[] }

/** Search only the public tree supplied by the server, including deep leaves. */
export function categoryMatches(nodes: CategoryNode[], query: string, _locale: string): CategoryMatch[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return nodes.map(node => ({ node, ancestors: [] }));
  const results: CategoryMatch[] = [];
  const visit = (branch: CategoryNode[], ancestors: CategoryNode[]) => {
    for (const node of branch) {
      if ([node.nameEn, node.nameAr].some(name => name?.toLocaleLowerCase().includes(needle))) {
        results.push({ node, ancestors });
      }
      visit(node.children, [...ancestors, node]);
    }
  };
  visit(nodes, []);
  return results;
}
