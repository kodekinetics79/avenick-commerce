/**
 * A deliberately small, reviewed demo slice from the client's bid-history
 * shortlist. These are sourcing candidates, so they carry no current price or
 * stock and stay off the consumer channel; the storefront can still discover
 * them in B2B and open an RFQ.
 *
 * The source descriptions are retained as factual evidence. The selection and
 * its provenance live in code because the original workbook is private and is
 * not needed to render the listing.
 */
const rows = [
  {
    category: "Batteries & Power",
    manufacturer: "FIAMM",
    partNumber: "SDH 15",
    name: "FIAMM SDH 15 Battery Cell",
    nameAr: "خلية بطارية FIAMM SDH 15",
    description: "2 V, 560 Ah at C10, 1.80 V/cell at 20°C; float voltage 2.23 V/cell at 20°C; connection torque 10–12 Nm; maximum charge current 84 A.",
  },
  {
    category: "Filtration & Water Treatment",
    manufacturer: "AMERICAN AIR FILTER (AAF)",
    partNumber: "AAF - 02AX-NW",
    name: "AAF DuraShield BN Filter Cartridge 02AX-NW",
    nameAr: "خرطوشة فلتر AAF DuraShield BN موديل 02AX-NW",
    description: "AAF 02AX-NW DuraShield BN filter cartridge; listed weight 5.8 kg net and 6.8 kg gross per cartridge.",
  },
  {
    category: "Instrumentation & Sensors",
    manufacturer: "AMERITROL INC",
    partNumber: "IX-2575-D",
    name: "Ameritrol IX-2575-D Flow Switch",
    nameAr: "مفتاح تدفق Ameritrol موديل IX-2575-D",
    description: "Industrial flow switch with ¼ in FNPT inlet and ¾ in FNPT outlet, 24 VDC or VAC input, SPDT relay output, 316L stainless-steel wetted parts and a NEMA 4X / explosion-proof enclosure.",
  },
  {
    category: "Valves & Flow Control",
    manufacturer: "SWAGELOK CO",
    partNumber: "SS-6C-100",
    name: "Swagelok SS-6C-100 Poppet Check Valve",
    nameAr: "صمام عدم رجوع بوبيت Swagelok موديل SS-6C-100",
    description: "Stainless-steel poppet check valve, fixed pressure, 3/8 in Swagelok tube fitting and 100 psig (7 bar) set pressure.",
  },
  {
    category: "Test & Measurement",
    manufacturer: "Fluke",
    partNumber: "FLUKE 87V",
    name: "Fluke 87V Industrial Digital Multimeter",
    nameAr: "جهاز قياس رقمي صناعي Fluke 87V",
    description: "True-RMS industrial digital multimeter with temperature measurement for electrical maintenance and troubleshooting.",
  },
  {
    category: "Mechanical Parts",
    manufacturer: "BOLENZ & SCHAFER",
    partNumber: "AK14-350-15",
    name: "Roth AK14-350-15 Piston Accumulator",
    nameAr: "مركم مكبسي Roth موديل AK14-350-15",
    description: "Roth piston accumulator type AK14-350-15, design 0/0/1/mRV/FG/0/50/22, supplied against the referenced Roth drawing.",
  },
  {
    category: "Electrical & Automation",
    manufacturer: "Thomas & Betts",
    partNumber: "3700410",
    name: "Thomas & Betts Elastimold 3700410 Compression Lug",
    nameAr: "طرف كابل ضغط Elastimold 3700410 من Thomas & Betts",
    description: "Elastimold stick-operated deadbreak compression lug for 1000 kcmil aluminum and compressed stranded conductor, aluminum construction.",
  },
] as const;

export const DEMO_BID_SOURCE_QUOTE_PRODUCTS = rows.map((row, index) => {
  const categorySlug = `bid-source-demo-${row.category.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
  return {
    sourceSheet: "Client quote-products shortlist",
    sourceRow: index + 1,
    sellerKey: "bid-source-demo",
    family: row.category,
    subcategory: "Quote products",
    familyAr: null,
    subcategoryAr: null,
    nameAr: row.nameAr,
    descriptionAr: null,
    categorySlug,
    manufacturer: row.manufacturer,
    brand: row.manufacturer,
    name: row.name,
    description: row.description,
    partNumber: row.partNumber,
    partNumberItem: row.partNumber,
    sku: `DEMO-QUOTE-${row.partNumber.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "")}`,
    unitPriceSAR: null,
    stockAvailable: null,
    isB2CEnabled: false,
  };
});
