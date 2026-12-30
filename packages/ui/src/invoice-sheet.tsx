/**
 * One printed tax invoice or credit note: A4, English and Arabic. It draws what
 * it is given and looks nothing up. Its labels are both languages on purpose,
 * whatever the reader's, because the sheet is the same document for everyone.
 */
import type { ReactNode } from "react";
import type { InvoiceView, InvoiceViewAddress, InvoiceViewParty } from "@avenick/utils/invoice-view";
import { encodeQr } from "@avenick/utils/qr-matrix";

export interface InvoiceSheetProps {
  invoice: InvoiceView;
  /** A QR picture to use instead of the one drawn from the invoice's text. */
  qr?: ReactNode;
  /** The platform, named when it sold or issued the sale. */
  platformName?: string;
}

type Words = readonly [en: string, ar: string];

const ARABIC = /[\u0600-\u06FF]/;

const PAYMENT: Record<NonNullable<InvoiceView["paymentMeans"]>, Words> = {
  "10": ["Cash", "نقداً"],
  "30": ["Bank transfer", "تحويل بنكي"],
  "42": ["Payment to bank account", "دفع إلى حساب بنكي"],
  "48": ["Bank card", "بطاقة مصرفية"],
  "1": ["Not specified", "غير محدد"],
};

const ID_SCHEME: Record<string, Words> = {
  CRN: ["CR", "السجل التجاري"],
  "700": ["700 number", "الرقم الموحد 700"],
};

/** Grouped for reading; the digits are the ones given. */
function money(value: string): string {
  const [whole = "", fraction] = value.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

function title(invoice: InvoiceView): Words {
  const simplified = invoice.profile === "SIMPLIFIED";
  if (invoice.kind === "CREDIT_NOTE") {
    return simplified ? ["Simplified credit note", "إشعار دائن مبسط"] : ["Tax credit note", "إشعار دائن ضريبي"];
  }
  return simplified ? ["Simplified tax invoice", "فاتورة ضريبية مبسطة"] : ["Tax invoice", "فاتورة ضريبية"];
}

/** What stops this sheet from being a finished tax invoice. */
function warnings(invoice: InvoiceView): Words[] {
  const list: Words[] = [];
  if (invoice.status === "DRAFT") list.push(["Draft: not a tax invoice", "مسودة وليست فاتورة ضريبية"]);
  if (invoice.isTest) list.push(["Test document: not a tax invoice", "مستند اختبار وليس فاتورة ضريبية"]);
  if (invoice.voided) {
    list.push(["Voided and never sent to the tax authority: not a tax document", "ملغى ولم يُرسل إلى الهيئة، وليس مستنداً ضريبياً"]);
  } else if (invoice.status === "REJECTED") {
    list.push(["Refused by the tax authority: not a tax invoice", "مرفوض من الهيئة وليس فاتورة ضريبية"]);
  } else if (invoice.profile === "STANDARD" && (invoice.status === "PENDING" || invoice.status === "SUBMITTING")) {
    list.push([
      "Not yet cleared by the tax authority. Do not give it to the buyer as a tax invoice.",
      "لم تعتمدها الهيئة بعد. لا تُسلَّم للمشتري كفاتورة ضريبية.",
    ]);
  }
  return list;
}

const englishAddress = (a: InvoiceViewAddress) =>
  [
    a.buildingNumber && `Building ${a.buildingNumber}`,
    a.street,
    a.additionalStreet,
    a.district,
    [a.city, a.postalZone].filter(Boolean).join(" "),
    a.region,
    a.plotIdentification && `Additional no. ${a.plotIdentification}`,
    a.countryCode === "SA" ? "Saudi Arabia" : a.countryCode,
  ]
    .filter(Boolean)
    .join(", ");

const arabicAddress = (a: InvoiceViewAddress) =>
  [
    a.buildingNumber && `مبنى ${a.buildingNumber}`,
    a.street,
    a.additionalStreet,
    a.district,
    [a.city, a.postalZone].filter(Boolean).join(" "),
    a.region,
    a.plotIdentification && `الرقم الإضافي ${a.plotIdentification}`,
    a.countryCode === "SA" ? "المملكة العربية السعودية" : a.countryCode,
  ]
    .filter(Boolean)
    .join("، ");

/** The address each language can read: the one in Arabic script goes in the Arabic line. */
function addresses(party: InvoiceViewParty): { en: string | null; ar: string | null } {
  const held = party.address;
  const inArabic = held && ARABIC.test([held.street, held.district, held.city].join(""));
  const english = party.addressEn ?? (inArabic ? null : held);
  return { en: english && englishAddress(english), ar: inArabic ? arabicAddress(held) : null };
}

const Ar = ({ children }: { children: ReactNode }) => (
  <span lang="ar" dir="rtl">
    {children}
  </span>
);

const Label = ({ words }: { words: Words }) => (
  <span className="inv-label">
    <span>{words[0]}</span>
    <Ar>{words[1]}</Ar>
  </span>
);

function Party({ heading, party }: { heading: Words; party: InvoiceViewParty | null }) {
  const address = party ? addresses(party) : null;
  const scheme = party?.id ? (ID_SCHEME[party.id.scheme] ?? [party.id.scheme, party.id.scheme]) : null;
  return (
    <section className="inv-party">
      <h2>
        <Label words={heading} />
      </h2>
      {party?.nameEn ? <p className="inv-name">{party.nameEn}</p> : null}
      {party?.nameAr ? (
        <p className="inv-name" lang="ar" dir="rtl">
          {party.nameAr}
        </p>
      ) : null}
      {address?.en ? <p>{address.en}</p> : null}
      {address?.ar ? (
        <p lang="ar" dir="rtl">
          {address.ar}
        </p>
      ) : null}
      <dl>
        {party?.vatNumber ? (
          <div>
            <dt>VAT number · <Ar>الرقم الضريبي</Ar></dt>
            <dd>{party.vatNumber}</dd>
          </div>
        ) : null}
        {party?.id && scheme ? (
          <div>
            <dt>
              {scheme[0]} · <Ar>{scheme[1]}</Ar>
            </dt>
            <dd>{party.id.value}</dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

const COLUMNS: Words[] = [
  ["Description", "الوصف"],
  ["Qty", "الكمية"],
  ["Unit price", "سعر الوحدة"],
  ["Discount", "الخصم"],
  ["Taxable", "الخاضع للضريبة"],
  ["VAT rate", "نسبة الضريبة"],
  ["VAT", "الضريبة"],
  ["Total", "الإجمالي"],
];

/**
 * The text as a QR symbol: black on white whatever the theme, inside the four
 * light modules a scanner needs round it. Null when it is too long for one.
 */
function qrPicture(text: string): ReactNode {
  let matrix: boolean[][];
  try {
    matrix = encodeQr(text);
  } catch {
    return null;
  }
  // One stroke of the path for each run of dark modules in a row.
  const d = matrix
    .map((row, y) =>
      row
        .map((dark) => (dark ? "1" : "0"))
        .join("")
        .replace(/1+|0+/g, (run, x: number) => (run[0] === "1" ? `M${x + 4} ${y + 4}h${run.length}v1h-${run.length}z` : "")),
    )
    .join("");
  const side = matrix.length + 8;
  return (
    <svg
      viewBox={`0 0 ${side} ${side}`}
      role="img"
      aria-label="QR code of this document · رمز الاستجابة السريعة لهذا المستند"
      shapeRendering="crispEdges"
    >
      <rect width={side} height={side} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

export function InvoiceSheet({ invoice, qr, platformName }: InvoiceSheetProps) {
  const [titleEn, titleAr] = title(invoice);
  const supplier = invoice.seller.nameEn ?? invoice.seller.nameAr ?? "";
  const meta: [Words, ReactNode][] = [];
  const add = (words: Words, value: ReactNode) => {
    if (value) meta.push([words, value]);
  };
  add(invoice.kind === "CREDIT_NOTE" ? ["Credit note number", "رقم الإشعار"] : ["Invoice number", "رقم الفاتورة"], invoice.number);
  add(["Issue date and time", "تاريخ ووقت الإصدار"], [invoice.issueDate, invoice.issueTime].filter(Boolean).join(" "));
  add(["Supply date", "تاريخ التوريد"], invoice.supplyDate);
  add(["Order", "الطلب"], invoice.orderNumber);
  add(
    ["Payment", "الدفع"],
    invoice.paymentMeans ? (
      <>
        {PAYMENT[invoice.paymentMeans][0]} · <Ar>{PAYMENT[invoice.paymentMeans][1]}</Ar>
      </>
    ) : null,
  );
  add(["Currency", "العملة"], invoice.currency);
  add(["Purchase order", "أمر الشراء"], invoice.purchaseOrderRef);

  const totals: [Words, string][] = [
    [["Total before discount", "الإجمالي قبل الخصم"], invoice.totals.beforeDiscount],
    [["Discount", "الخصم"], invoice.totals.discount],
    [["Total excluding VAT", "الإجمالي غير شامل الضريبة"], invoice.totals.taxable],
    [["VAT 15%", "ضريبة القيمة المضافة 15%"], invoice.totals.vat],
    ...(Number(invoice.totals.rounding) !== 0 ? [[["Rounding", "التقريب"], invoice.totals.rounding] as [Words, string]] : []),
    [["Total including VAT", "الإجمالي شامل الضريبة"], invoice.totals.total],
  ];

  const texts: [Words, string | null][] = [
    [["Payment terms", "شروط الدفع"], invoice.paymentTerms],
    [["Bank and payment details", "بيانات البنك والدفع"], invoice.bankDetails],
    [["Notes", "ملاحظات"], invoice.notes],
  ];

  const picture = qr ?? (invoice.qr ? qrPicture(invoice.qr) : null);

  return (
    <article className="invoice-sheet" dir="ltr">
      <header className="inv-head">
        <div>
          <h1>{titleEn}</h1>
          <p className="inv-title-ar" lang="ar" dir="rtl">
            {titleAr}
          </p>
        </div>
        <div className="inv-head-supplier">
          {invoice.seller.nameEn ? <p>{invoice.seller.nameEn}</p> : null}
          {invoice.seller.nameAr ? (
            <p lang="ar" dir="rtl">
              {invoice.seller.nameAr}
            </p>
          ) : null}
        </div>
      </header>

      {warnings(invoice).map(([en, ar]) => (
        <p className="inv-warning" role="note" key={en}>
          <strong>{en}</strong> <Ar>{ar}</Ar>
        </p>
      ))}

      <dl className="inv-meta">
        {meta.map(([words, value]) => (
          <div key={words[0]}>
            <dt>
              <Label words={words} />
            </dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      {invoice.reference ? (
        <p className="inv-reference">
          Corrects invoice <Ar>تصحيح للفاتورة</Ar> {invoice.reference.number} · {invoice.reference.issueDate}. {invoice.reference.reason}
        </p>
      ) : null}

      <div className="inv-parties">
        <Party heading={["Seller", "البائع"]} party={invoice.seller} />
        <Party heading={["Buyer", "المشتري"]} party={invoice.buyer} />
      </div>

      <div className="inv-lines">
        <table>
          <thead>
            <tr>
              <th>#</th>
              {COLUMNS.map((words) => (
                <th key={words[0]}>
                  {words[0]}
                  <br />
                  <Ar>{words[1]}</Ar>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line, index) => (
              <tr key={index}>
                <td>{index + 1}</td>
                <td>
                  {line.nameEn ? <strong>{line.nameEn}</strong> : null}
                  {line.nameAr ? (
                    <span className="inv-line-ar" lang="ar" dir="rtl">
                      {line.nameAr}
                    </span>
                  ) : null}
                  {line.sku ? <small>{line.sku}</small> : null}
                </td>
                <td>{line.quantity}</td>
                <td>{money(line.unitPrice)}</td>
                <td>{money(line.discount)}</td>
                <td>{money(line.taxable)}</td>
                <td>{line.vatRate}%</td>
                <td>{money(line.vatAmount)}</td>
                <td>{money(line.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="inv-foot">
        {picture || invoice.qr ? (
          <figure className="inv-qr">
            <div className="inv-qr-code">{picture ?? <code>{invoice.qr}</code>}</div>
            <figcaption>
              {picture ? "Scan to check" : "QR code text"} · <Ar>{picture ? "امسح للتحقق" : "نص رمز الاستجابة السريعة"}</Ar>
            </figcaption>
          </figure>
        ) : (
          <div className="inv-qr" />
        )}
        <dl className="inv-totals">
          {totals.map(([words, value]) => (
            <div key={words[0]}>
              <dt>
                <Label words={words} />
              </dt>
              <dd>
                {money(value)} {invoice.currency}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {texts.map(([words, value]) =>
        value ? (
          <section className="inv-text" key={words[0]}>
            <h2>
              <Label words={words} />
            </h2>
            <p dir="auto">{value}</p>
          </section>
        ) : null,
      )}

      <footer className="inv-footer">
        {invoice.thirdParty && platformName ? (
          <p>
            Issued by {platformName} on behalf of {supplier}
            <br />
            <Ar>
              صادرة من {platformName} نيابة عن {invoice.seller.nameAr ?? supplier}
            </Ar>
          </p>
        ) : null}
        {invoice.footerNote ? <p dir="auto">{invoice.footerNote}</p> : null}
        {platformName ? (
          <p>
            Sold through {platformName} · Order {invoice.orderNumber}
          </p>
        ) : null}
        {invoice.uuid ? <p>UUID {invoice.uuid}</p> : null}
      </footer>
    </article>
  );
}
