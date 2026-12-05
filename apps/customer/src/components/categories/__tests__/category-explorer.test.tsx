// @vitest-environment jsdom
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../messages/en.json";
import { CategoryExplorer } from "../category-explorer";
import type { CategoryNode } from "@/lib/category-tree";
afterEach(cleanup);
const child: CategoryNode={id:"leaf",slug:"agm/12",nameEn:"AGM Batteries",nameAr:"بطاريات",iconName:null,parentId:"root",children:[]};
const root: CategoryNode={id:"root",slug:"power",nameEn:"Power",nameAr:"الطاقة",iconName:null,parentId:null,children:[child]};
function view(nodes=[root]){return render(<NextIntlClientProvider locale="en" messages={en}><CategoryExplorer nodes={nodes} locale="en" /></NextIntlClientProvider>);}
describe("category explorer",()=>{
 it("keeps cards as crawlable links and narrows with a labelled search",()=>{
  view();expect(screen.getByRole("link",{name:/Power/}).getAttribute("href")).toBe("/categories/power");
  fireEvent.change(screen.getByRole("searchbox"),{target:{value:"AGM"}});
  expect(screen.getByRole("link",{name:/AGM Batteries/}).getAttribute("href")).toBe("/categories/agm%2F12");
  fireEvent.change(screen.getByRole("searchbox"),{target:{value:"unknown"}});
  expect(screen.queryByRole("link",{name:/AGM Batteries/})).toBeNull();
  fireEvent.click(screen.getByLabelText("Clear search"));
  expect(screen.getByRole("link",{name:/Power/})).toBeTruthy();
 });
 it("shows no department links when the public tree is empty",()=>{view([]);expect(screen.queryByRole("link",{name:/Browse/})).toBeNull();});
});
