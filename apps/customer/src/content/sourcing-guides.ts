export type GuideLocale = "en" | "ar";

export interface GuideCopy {
  title: string;
  description: string;
  intro: string;
  sections: Array<{ id: string; title: string; paragraphs: string[]; checklist?: string[] }>;
  checklistTitle: string;
  checklist: string[];
}

export interface SourcingGuide {
  slug: string;
  copy: Record<GuideLocale, GuideCopy>;
  sources: Array<{ title: string; url: string }>;
}

/** Original purchasing checklists. References support the named concepts, not product suitability. */
export const sourcingGuides: SourcingGuide[] = [
  {
    slug: "industrial-rfq-checklist",
    copy: {
      en: {
        title: "Industrial RFQ checklist: get comparable quotations",
        description: "Prepare an industrial RFQ with exact part numbers, quantities, documents and delivery requirements so supplier quotations are easier to compare.",
        intro: "A useful request for quotation gives every supplier the same requirement and makes unanswered questions visible. Before requesting prices, assemble one brief that purchasing, engineering and the receiving team can all read. The checklist below is a practical starting point; adapt it to the equipment and purchasing process involved.",
        sections: [
          {
            id: "identify",
            title: "Identify each requested item",
            paragraphs: [
              "Give each line a stable reference. Record the manufacturer, complete manufacturer part number, plain-language description, quantity and unit of measure. Keep a supplier SKU in a separate field: it may be useful for ordering, but it is not automatically the manufacturer's reference. Preserve leading zeros, hyphens and option suffixes when copying identifiers.",
              "Where a GTIN is supplied, Verified by GS1 can help check the associated identifier and company information. That identity check does not establish engineering compatibility. If a nameplate is unclear, attach a readable photograph and mark the uncertain characters instead of guessing a part number.",
            ],
          },
          {
            id: "scope",
            title: "Define the technical and supply scope",
            paragraphs: [
              "Attach the relevant manufacturer datasheet or drawing and identify the version you are using. List the requirements the supplier must confirm, including configuration, connection type, dimensions or other application-specific attributes. Ask the responsible technical person to define acceptance criteria; the purchasing description should not silently decide compatibility.",
              "State whether accessories, connectors, mounting parts or documentation must be included. If alternatives are acceptable, ask suppliers to quote them separately, identify every deviation and provide supporting documents. A proposed replacement should remain a proposal until the required technical approval is recorded.",
            ],
          },
          {
            id: "delivery",
            title: "Make quantities and delivery requirements explicit",
            paragraphs: [
              "Specify whether the quantity means individual pieces, packs, sets, metres or another unit. Ask for the number of items per pack, the minimum order and any order increment. Include the destination, required arrival date and whether partial deliveries are acceptable. Distinguish a required date from a supplier's confirmed commitment.",
              "Request separate statements for stock available now, preparation time, dispatch timing and estimated transit. If an Incoterms rule is proposed, record the rule, named place and edition. ICC describes these rules as allocating responsibilities, costs and risks; the quotation still needs the other commercial details relevant to your purchase.",
            ],
          },
          {
            id: "response",
            title: "Give suppliers a clear response format",
            paragraphs: [
              "Ask each supplier to respond against your line references and show currency, unit price, line total, freight, taxes where applicable, quotation validity and payment terms. Request an explicit answer to each mandatory document or condition. Treat a blank field as an open question rather than an included service.",
              "Before sending, remove internal bid history, unrelated customer information and confidential prices from attachments. Keep one controlled version of the RFQ, with a change record if requirements are revised. When clarifications change the requirement, give the same updated brief to every supplier whose quotation you intend to compare.",
            ],
          },
        ],
        checklistTitle: "Before you request a quote",
        checklist: [
          "Manufacturer, full part number and item description are separate fields.",
          "Quantity, unit, pack size and required accessories are unambiguous.",
          "Datasheet or drawing references and acceptance criteria are included.",
          "Destination, timing and rules for alternatives or partial delivery are stated.",
          "The response format asks suppliers to identify exclusions and deviations.",
        ],
      },
      ar: {
        title: "قائمة إعداد طلب عرض سعر للمواد الصناعية",
        description: "جهّز طلب عرض السعر بأرقام القطع والكميات والمستندات ومتطلبات التسليم لتسهيل مقارنة عروض الموردين.",
        intro: "يعطي طلب عرض السعر الواضح جميع الموردين المتطلبات نفسها، ويُظهر الأسئلة التي لم تُحسم بعد. قبل طلب الأسعار، أعدّ ملفًا يستطيع فريق المشتريات والفريق الفني وفريق الاستلام فهمه. استخدم القائمة التالية نقطة بداية، وعدّلها بما يناسب المعدّات وإجراءات الشراء لديك.",
        sections: [
          {
            id: "identify",
            title: "عرّف كل صنف مطلوب بدقة",
            paragraphs: [
              "خصص مرجعًا ثابتًا لكل بند. سجّل اسم الشركة المصنّعة ورقم القطعة الكامل ووصفًا واضحًا والكمية ووحدة القياس. احتفظ برمز الصنف لدى المورد في حقل منفصل؛ فقد يكون مفيدًا للطلب، لكنه لا يمثل بالضرورة مرجع الشركة المصنّعة. حافظ على الأصفار في بداية الرقم والشرطات ولواحق الخيارات عند نقل المعرّفات.",
              "إذا توفّر رقم GTIN، يمكن لخدمة Verified by GS1 المساعدة في التحقق من بيانات المعرّف والشركة المرتبطة به. هذا التحقق من الهوية لا يثبت التوافق الهندسي. إذا كانت لوحة البيانات غير واضحة، أرفق صورة مقروءة وحدد الأحرف غير المؤكدة بدلًا من تخمين رقم القطعة.",
            ],
          },
          {
            id: "scope",
            title: "حدد النطاق الفني ونطاق التوريد",
            paragraphs: [
              "أرفق ورقة البيانات أو الرسم المناسب من الشركة المصنّعة، وحدد النسخة التي تعتمد عليها. اذكر المتطلبات التي يجب على المورد تأكيدها، مثل التكوين ونوع التوصيل والأبعاد والخصائص المتعلقة بالتطبيق. اطلب من المسؤول الفني تحديد معايير القبول؛ فلا ينبغي أن يحسم الوصف الشرائي التوافق ضمنيًا.",
              "بيّن ما إذا كان العرض يجب أن يشمل الملحقات والموصلات وأجزاء التثبيت والمستندات. إذا كانت البدائل مقبولة، فاطلب تسعيرها على نحو منفصل، مع تحديد كل اختلاف وإرفاق مستنداته. يبقى البديل المقترح اقتراحًا إلى أن تُسجّل الموافقة الفنية المطلوبة.",
            ],
          },
          {
            id: "delivery",
            title: "وضح الكميات ومتطلبات التسليم",
            paragraphs: [
              "حدد هل تعني الكمية قطعًا منفردة أم عبوات أم أطقمًا أم أمتارًا أم وحدة أخرى. اطلب عدد القطع في العبوة والحد الأدنى للطلب ومضاعفات الكمية المقبولة. أدرج الوجهة وتاريخ الوصول المطلوب، وبيّن ما إذا كان التسليم الجزئي مقبولًا. ميّز بين التاريخ الذي تحتاج إليه والالتزام الذي يؤكده المورد.",
              "اطلب توضيحًا منفصلًا للمخزون المتاح حاليًا ومدة التجهيز وموعد الإرسال ومدة النقل التقديرية. إذا اقتُرحت قاعدة من قواعد Incoterms، فسجّل القاعدة والمكان المحدد والإصدار. توضح غرفة التجارة الدولية أن هذه القواعد توزع المسؤوليات والتكاليف والمخاطر، وتبقى بقية التفاصيل التجارية اللازمة لعملية الشراء بحاجة إلى توضيح في العرض.",
            ],
          },
          {
            id: "response",
            title: "حدد صيغة واضحة لرد الموردين",
            paragraphs: [
              "اطلب من كل مورد الرد وفق مراجع بنودك، مع بيان العملة وسعر الوحدة وإجمالي البند والشحن والضرائب عند انطباقها وصلاحية العرض وشروط الدفع. اطلب إجابة صريحة عن كل مستند أو شرط إلزامي. تعامل مع الحقل الفارغ باعتباره سؤالًا مفتوحًا، لا خدمة مشمولة تلقائيًا.",
              "قبل الإرسال، احذف سجل العطاءات الداخلي وبيانات العملاء غير المعنيين والأسعار السرية من المرفقات. احتفظ بنسخة معتمدة واحدة من الطلب وسجل للتغييرات عند تعديل المتطلبات. وإذا غيّرت التوضيحات نطاق الطلب، فأرسل الملف المحدّث نفسه إلى جميع الموردين الذين ستقارن عروضهم.",
            ],
          },
        ],
        checklistTitle: "قبل طلب عرض السعر",
        checklist: [
          "اسم المصنّع ورقم القطعة الكامل والوصف في حقول منفصلة.",
          "الكمية والوحدة وحجم العبوة والملحقات المطلوبة واضحة.",
          "مراجع أوراق البيانات أو الرسومات ومعايير القبول مرفقة.",
          "الوجهة والتوقيت وشروط البدائل والتسليم الجزئي محددة.",
          "صيغة الرد تطلب من المورد بيان الاستثناءات والاختلافات.",
        ],
      },
    },
    sources: [
      { title: "GS1: identifier and company lookup", url: "https://www2.gs1.org/services/verified-by-gs1" },
      { title: "ICC: responsibilities, costs and risks under Incoterms rules", url: "https://iccwbo.org/business-solutions/incoterms-rules/" },
    ],
  },
  {
    slug: "verify-part-number-datasheet",
    copy: {
      en: {
        title: "Verify a manufacturer part number and datasheet",
        description: "Check a full manufacturer part number, document revision and proposed replacement before requesting or accepting an industrial product quotation.",
        intro: "A familiar product photograph or family name is not enough to confirm an industrial part. Start with the exact orderable reference, then check that the documentation applies to that reference and the intended configuration. This workflow helps organise the evidence for a technical review; it does not replace that review.",
        sections: [
          {
            id: "record",
            title: "Keep the original identifier and its source",
            paragraphs: [
              "Record the part number exactly as shown on the nameplate, existing purchase document or manufacturer record. Keep the source alongside it, including a photograph where appropriate. Separate manufacturer part number, supplier SKU, asset tag and serial number. They answer different questions and should not be merged into one ambiguous code.",
              "Do not remove a suffix because a shorter search produces more results. Record uncertain characters explicitly and ask the equipment owner or manufacturer to resolve them. If a GTIN is available, GS1's lookup can support an identity check, but it does not substitute for matching the manufacturer's full product configuration.",
            ],
          },
          {
            id: "manufacturer",
            title: "Find documentation on the manufacturer's site",
            paragraphs: [
              "Search the manufacturer's own website using the complete reference. Open the matching product page and its documents rather than relying on a search-result snippet or an unattributed PDF. As one manufacturer example, Schneider Electric's support guidance describes finding a product by reference and obtaining its technical information from the product page.",
              "Record the document title, document number or revision where provided, source URL and the date your team retrieved it. Some documents describe an entire family; check the tables, option codes and notes to establish which statements apply to the requested model. A document's filename alone is not sufficient evidence of a match.",
            ],
          },
          {
            id: "compare",
            title: "Compare the requirement with the documented configuration",
            paragraphs: [
              "Create a short requirement table with one row per attribute that matters to the application. Put the requested value, the manufacturer's documented value and the source page or section beside each other. Leave unresolved values marked as unresolved. This is more useful than treating a catalogue description as a complete specification.",
              "Ask the responsible technical reviewer which attributes require confirmation. These may include dimensions, connections, materials, operating conditions, approvals or accessories, depending on the equipment. Do not infer a rating from a similar model, and do not assume that a certificate listed for a family covers every option or destination.",
            ],
          },
          {
            id: "replacement",
            title: "Keep replacements and document changes visible",
            paragraphs: [
              "If the original part is unavailable, keep its reference in the request and add the proposed replacement in a separate field. Ask for the manufacturer's replacement notice or a documented explanation of the differences. Similar names, matching dimensions or a seller's description do not by themselves establish interchangeability.",
              "Save the approved document set with the quotation reference. If the supplier changes the part, configuration or supporting document, review that change before releasing the purchase. At receipt, compare the supplied labels and documents with the approved requirement and route discrepancies to the responsible team before accepting a substitution.",
            ],
          },
        ],
        checklistTitle: "Evidence to keep with the item",
        checklist: [
          "Original full reference and the source from which it was transcribed.",
          "Official product URL and applicable datasheet or drawing reference.",
          "Document revision when available and your retrieval date.",
          "A requirement comparison with unresolved fields clearly marked.",
          "Separate replacement reference, deviations and recorded technical approval.",
        ],
      },
      ar: {
        title: "التحقق من رقم قطعة المصنّع وورقة البيانات",
        description: "تحقق من رقم القطعة الكامل ونسخة المستند والبديل المقترح قبل طلب عرض سعر لمنتج صناعي أو قبوله.",
        intro: "لا تكفي صورة مألوفة للمنتج أو اسم عائلته لتأكيد هوية قطعة صناعية. ابدأ بالمرجع الدقيق القابل للطلب، ثم تحقق من انطباق المستندات عليه وعلى التكوين المقصود. تساعدك هذه الخطوات على تنظيم الأدلة للمراجعة الفنية، لكنها لا تحل محل تلك المراجعة.",
        sections: [
          {
            id: "record",
            title: "احتفظ بالمعرّف الأصلي ومصدره",
            paragraphs: [
              "سجّل رقم القطعة كما يظهر تمامًا على لوحة البيانات أو مستند الشراء السابق أو سجل الشركة المصنّعة. احتفظ بالمصدر معه، وأرفق صورة عند الحاجة. افصل بين رقم قطعة المصنّع ورمز الصنف لدى المورد ورقم الأصل والرقم التسلسلي؛ فلكل منها وظيفة مختلفة، ولا ينبغي دمجها في رمز واحد مبهم.",
              "لا تحذف لاحقة لأن البحث بالرقم الأقصر يعطي نتائج أكثر. دوّن الأحرف غير المؤكدة بوضوح، واطلب من مالك المعدّة أو الشركة المصنّعة حسمها. إذا توفر GTIN، يمكن أن تدعم خدمة GS1 التحقق من الهوية، لكنها لا تغني عن مطابقة التكوين الكامل للمنتج لدى المصنّع.",
            ],
          },
          {
            id: "manufacturer",
            title: "ابحث عن المستندات في موقع المصنّع",
            paragraphs: [
              "ابحث في الموقع الرسمي للشركة المصنّعة باستخدام المرجع الكامل. افتح صفحة المنتج المطابقة ومستنداتها بدلًا من الاعتماد على مقتطف نتيجة البحث أو ملف PDF مجهول المصدر. وعلى سبيل المثال، تشرح إرشادات دعم Schneider Electric البحث عن المنتج بمرجعه والحصول على معلوماته الفنية من صفحة المنتج.",
              "سجّل عنوان المستند ورقمه أو مراجعته إن وُجدا، ورابط المصدر وتاريخ استرجاع فريقك له. تصف بعض المستندات عائلة كاملة من المنتجات؛ راجع الجداول ورموز الخيارات والملاحظات لتحديد البيانات التي تنطبق على الطراز المطلوب. اسم الملف وحده ليس دليلًا كافيًا على المطابقة.",
            ],
          },
          {
            id: "compare",
            title: "قارن المتطلبات بالتكوين الموثّق",
            paragraphs: [
              "أنشئ جدول متطلبات مختصرًا، بصف لكل خاصية مهمة للتطبيق. ضع القيمة المطلوبة والقيمة الموثقة من المصنّع ورقم الصفحة أو القسم المرجعي جنبًا إلى جنب. اترك القيم غير المحسومة موسومة بوضوح. يفيد ذلك أكثر من اعتبار وصف الكتالوج مواصفة مكتملة.",
              "اطلب من المراجع الفني المسؤول تحديد الخصائص التي تحتاج إلى تأكيد. قد تشمل الأبعاد والتوصيلات والمواد وظروف التشغيل والاعتمادات والملحقات بحسب المعدّة. لا تستنتج قيمة تصنيف من طراز مشابه، ولا تفترض أن شهادة مدرجة لعائلة منتجات تشمل كل خيار أو وجهة استخدام.",
            ],
          },
          {
            id: "replacement",
            title: "أبقِ البدائل وتغييرات المستندات واضحة",
            paragraphs: [
              "إذا لم تتوفر القطعة الأصلية، فاحتفظ بمرجعها في الطلب وأضف البديل المقترح في حقل منفصل. اطلب إشعار الاستبدال من المصنّع أو تفسيرًا موثقًا للاختلافات. تشابه الأسماء أو تطابق الأبعاد أو وصف البائع لا يثبت وحده إمكانية استخدام القطعتين بالتبادل.",
              "احفظ مجموعة المستندات المعتمدة مع مرجع العرض. إذا غيّر المورد القطعة أو التكوين أو المستند الداعم، فراجع التغيير قبل إصدار أمر الشراء. وعند الاستلام، قارن الملصقات والمستندات الموردة بالمتطلبات المعتمدة، وأحِل الاختلافات إلى الفريق المسؤول قبل قبول أي بديل.",
            ],
          },
        ],
        checklistTitle: "الأدلة التي تُحفظ مع الصنف",
        checklist: [
          "المرجع الأصلي الكامل والمصدر الذي نُقل منه.",
          "رابط المنتج الرسمي ومرجع ورقة البيانات أو الرسم المنطبق.",
          "مراجعة المستند إن توفرت وتاريخ استرجاعه.",
          "مقارنة للمتطلبات مع تمييز الحقول غير المحسومة.",
          "مرجع منفصل للبديل والاختلافات والموافقة الفنية المسجلة.",
        ],
      },
    },
    sources: [
      { title: "Schneider Electric: locating technical documents by product reference", url: "https://www.se.com/es/es/faqs/FA311870/" },
      { title: "GS1: identifier and company lookup", url: "https://www2.gs1.org/services/verified-by-gs1" },
    ],
  },
  {
    slug: "compare-industrial-supplier-quotes",
    copy: {
      en: {
        title: "Compare industrial quotations beyond the unit price",
        description: "Compare supplier quotations using the same item scope, units, delivery assumptions and cost categories before choosing an industrial supply offer.",
        intro: "The lowest displayed unit price may describe a different pack, configuration or delivery responsibility. Build a comparison that exposes those differences before ranking quotations. Keep the supplier's original offer intact and record your normalised comparison separately, so every assumption can be checked and corrected.",
        sections: [
          {
            id: "same-item",
            title: "Confirm that the offers cover the same requirement",
            paragraphs: [
              "Match each offer to the RFQ line and compare manufacturer, full part number, configuration, condition and required accessories. Record deviations in a dedicated column. A cheaper alternative should not be presented as a price reduction on the requested item until the technical reviewer has accepted the substitution.",
              "Check the unit behind the price. A price per pack cannot be compared directly with a price per piece unless the pack quantity is confirmed. Write down the conversion and ask about minimum orders or ordering increments. Compare the actual purchasable quantity, including any excess caused by those constraints.",
            ],
          },
          {
            id: "cost",
            title: "Separate known costs from estimates and omissions",
            paragraphs: [
              "Build rows for the goods, mandatory accessories, packaging, freight, insurance and other charges relevant to your order. Mark each cost as included, quoted separately, estimated or unknown. Ask the supplier to clarify ambiguous exclusions. A blank freight cell should not become zero in the comparison.",
              "Record the quotation currency and use one documented exchange-rate assumption if your internal comparison requires a common currency. Keep that conversion separate from the supplier's quoted amount. Ask the responsible finance or logistics team to confirm applicable taxes, duties and their treatment rather than assuming one treatment for every destination or buyer.",
              "Show a subtotal of confirmed costs and a separate list of unresolved amounts. Calling a figure the total delivered cost while freight or other material charges remain unknown can hide the very difference the comparison is meant to reveal.",
            ],
          },
          {
            id: "timing",
            title: "Compare delivery responsibilities and timing",
            paragraphs: [
              "Keep availability, preparation time, dispatch and arrival as separate fields. Ask what event starts the quoted lead time, such as order acceptance or another stated condition. Distinguish an estimate from a confirmed date, and record whether the quotation allows partial deliveries and how that affects the requirement.",
              "Where Incoterms rules are used, compare the rule, named place and edition as well as the price. ICC explains that the rules allocate buyer and seller responsibilities, costs and risks. Do not treat two offers as equivalent merely because both contain a freight charge; clarify which transport and delivery obligations each offer includes.",
            ],
          },
          {
            id: "decision",
            title: "Document the decision and its open conditions",
            paragraphs: [
              "Compare quotation validity, payment schedule, required documents, stated warranty terms and return conditions. Link each entry to the supplier's actual quotation or clarification. If a point is important but unanswered, record who must resolve it before a purchase order can be released.",
              "Choose against agreed criteria such as technical acceptance, confirmed cost and delivery suitability. Keep the reasons for the selection alongside the comparison, including any approved exception. Before ordering, confirm that the selected quotation is still valid and that the final order reflects the accepted part, quantities, price and conditions.",
            ],
          },
        ],
        checklistTitle: "Columns for a useful quotation comparison",
        checklist: [
          "RFQ line, exact offered reference and technical deviations.",
          "Pricing unit, confirmed pack size and purchasable quantity.",
          "Currency, known charges, estimates and unresolved costs.",
          "Delivery rule, named place, timing basis and arrival requirement.",
          "Validity, payment conditions, supporting documents and decision owner.",
        ],
      },
      ar: {
        title: "مقارنة عروض التوريد الصناعي بما يتجاوز سعر الوحدة",
        description: "قارن عروض الموردين على أساس موحد للصنف والوحدات والتسليم وعناصر التكلفة قبل اختيار عرض التوريد الصناعي.",
        intro: "قد يشير أقل سعر وحدة معروض إلى عبوة أو تكوين أو مسؤولية تسليم مختلفة. أعدّ مقارنة تكشف هذه الفروق قبل ترتيب العروض. احتفظ بعرض المورد الأصلي كما هو، وسجّل المقارنة الموحدة على نحو منفصل حتى يمكن مراجعة كل افتراض وتصحيحه.",
        sections: [
          {
            id: "same-item",
            title: "تأكد من أن العروض تغطي المتطلب نفسه",
            paragraphs: [
              "اربط كل عرض ببند طلب السعر، وقارن المصنّع ورقم القطعة الكامل والتكوين والحالة والملحقات المطلوبة. سجّل الاختلافات في عمود مخصص. لا تعرض البديل الأرخص باعتباره تخفيضًا لسعر الصنف المطلوب قبل أن يقبل المراجع الفني الاستبدال.",
              "تحقق من الوحدة التي يستند إليها السعر. لا يمكن مقارنة سعر العبوة مباشرة بسعر القطعة ما لم تُؤكد كمية العبوة. دوّن عملية التحويل واستفسر عن الحد الأدنى للطلب ومضاعفات الكمية. قارن الكمية التي يمكن شراؤها فعليًا، بما فيها أي زيادة تفرضها تلك الشروط.",
            ],
          },
          {
            id: "cost",
            title: "افصل التكاليف المؤكدة عن التقديرات والنواقص",
            paragraphs: [
              "أنشئ صفوفًا للبضاعة والملحقات الإلزامية والتغليف والشحن والتأمين وغيرها من الرسوم المتعلقة بطلبك. صنّف كل تكلفة بأنها مشمولة أو مسعرة منفصلة أو تقديرية أو غير معروفة. اطلب من المورد توضيح الاستثناءات المبهمة. لا تحوّل خانة الشحن الفارغة إلى صفر في المقارنة.",
              "سجّل عملة العرض، واستخدم افتراضًا موثقًا واحدًا لسعر الصرف إذا كانت المقارنة الداخلية تتطلب عملة مشتركة. احتفظ بالتحويل منفصلًا عن المبلغ الذي عرضه المورد. اطلب من فريق المالية أو الخدمات اللوجستية المسؤول تأكيد الضرائب والرسوم المنطبقة وطريقة التعامل معها، بدلًا من افتراض معاملة واحدة لكل وجهة أو مشترٍ.",
              "اعرض مجموع التكاليف المؤكدة وقائمة منفصلة بالمبالغ غير المحسومة. وصف رقم بأنه إجمالي التكلفة حتى التسليم مع بقاء الشحن أو رسوم مؤثرة أخرى غير معروفة قد يخفي الفارق الذي أُعدّت المقارنة لإظهاره.",
            ],
          },
          {
            id: "timing",
            title: "قارن مسؤوليات التسليم والتوقيت",
            paragraphs: [
              "احتفظ بالتوفر ومدة التجهيز والإرسال والوصول في حقول منفصلة. اسأل عن الحدث الذي تبدأ منه مدة التوريد المذكورة، مثل قبول الطلب أو شرط آخر منصوص عليه. ميّز بين الموعد التقديري والتاريخ المؤكد، وسجّل قبول التسليم الجزئي وأثره في تلبية المتطلب.",
              "عند استخدام قواعد Incoterms، قارن القاعدة والمكان المحدد والإصدار إضافة إلى السعر. توضح غرفة التجارة الدولية أن هذه القواعد توزع المسؤوليات والتكاليف والمخاطر بين البائع والمشتري. لا تعتبر عرضين متكافئين لمجرد أن كليهما يذكر رسوم شحن؛ وضح التزامات النقل والتسليم التي يشملها كل عرض.",
            ],
          },
          {
            id: "decision",
            title: "وثّق القرار والشروط التي لم تُحسم",
            paragraphs: [
              "قارن صلاحية العرض وجدول الدفع والمستندات المطلوبة وشروط الضمان المذكورة وشروط الإرجاع. اربط كل معلومة بعرض المورد الفعلي أو بتوضيحه. إذا بقي أمر مهم دون إجابة، فحدد المسؤول عن حسمه قبل إصدار أمر الشراء.",
              "اختر وفق معايير متفق عليها، مثل القبول الفني والتكلفة المؤكدة وملاءمة التسليم. احتفظ بأسباب الاختيار مع المقارنة، بما فيها أي استثناء معتمد. قبل الطلب، تأكد من استمرار صلاحية العرض المختار ومن مطابقة أمر الشراء النهائي للقطعة والكميات والسعر والشروط المقبولة.",
            ],
          },
        ],
        checklistTitle: "أعمدة لمقارنة مفيدة بين عروض الأسعار",
        checklist: [
          "بند طلب السعر والمرجع المعروض بدقة والاختلافات الفنية.",
          "وحدة التسعير وحجم العبوة المؤكد والكمية القابلة للشراء.",
          "العملة والرسوم المؤكدة والتقديرات والتكاليف غير المحسومة.",
          "قاعدة التسليم والمكان المحدد وأساس التوقيت ومتطلب الوصول.",
          "الصلاحية وشروط الدفع والمستندات الداعمة وصاحب القرار.",
        ],
      },
    },
    sources: [
      { title: "ICC: responsibilities, costs and risks under Incoterms rules", url: "https://iccwbo.org/business-solutions/incoterms-rules/" },
    ],
  },
];

export function findSourcingGuide(slug: string): SourcingGuide | undefined {
  return sourcingGuides.find((guide) => guide.slug === slug);
}
