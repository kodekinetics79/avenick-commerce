import { describe, expect, it } from "vitest";
import { categoryMatches, discoveryLabel } from "../category-discovery";
import type { CategoryNode } from "@/lib/category-tree";
const leaf: CategoryNode = { id: "5", slug: "agm/12", nameEn: "AGM Batteries", nameAr: "بطاريات AGM", iconName: null, parentId: "4", children: [] };
const tree = ["Lead-Acid", "Rechargeable", "Energy Storage", "Batteries & Power"].reduce<CategoryNode[]>((children, name, i) => [{ id: String(4-i), slug: name, nameEn: name, nameAr: "", iconName: null, parentId: i===3?null:String(3-i), children }], [leaf]);
describe("category discovery", () => {
 it("shows only immediate categories until a buyer searches", () => {
  expect(categoryMatches(tree, "  ", "en").map(r=>r.node.nameEn)).toEqual(["Batteries & Power"]);
 });
 it("finds a fifth-level leaf with its complete ancestry", () => {
  const [result] = categoryMatches(tree, "aGm", "en");
  expect(result.node).toBe(leaf);
  expect(result.ancestors.map(n=>n.nameEn)).toEqual(["Batteries & Power","Energy Storage","Rechargeable","Lead-Acid"]);
 });
 it("matches Arabic and English without changing data or order", () => {
  const before=JSON.stringify(tree);
  expect(categoryMatches(tree,"بطاريات","ar")[0].node).toBe(leaf);
  expect(categoryMatches(tree,"AGM","ar")[0].node).toBe(leaf);
  expect(JSON.stringify(tree)).toBe(before);
  expect(discoveryLabel(tree[0],"ar")).toBe("Batteries & Power");
 });
 it("returns no fabricated categories for empty or unmatched input", () => {
  expect(categoryMatches([],"battery","en")).toEqual([]);
  expect(categoryMatches(tree,"not-a-category","en")).toEqual([]);
 });
});
