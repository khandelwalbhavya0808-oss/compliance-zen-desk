/**
 * Official source registries for European jurisdictions.
 *
 * Germany, Spain, France, Ireland and the Netherlands already had a rule pack,
 * each with a single bundled sample feed. Their official sources are added
 * here and spread into those packs. The other European countries in the
 * country directory had no sources at all; they get sources-only packs below,
 * with no rules — registering a source is not the same as assessing a
 * contract, so those countries stay "not assessed".
 *
 * Every URL was fetched from the monitoring environment on 2026-10-12, and the
 * institution's name taken from the site itself. Where a site blocks automated
 * clients, or offers an API this product does not call yet, the source is
 * manual and the access notes say why. Retrieval-only records never open
 * issues; a source is connected to a rule only where the rule itself names the
 * instrument the source publishes.
 */
import type { JurisdictionPack, SourceDefinition } from "../rules";

const VERIFIED_ON = "2026-10-12";

function manual(
  source: Omit<SourceDefinition, "connector" | "retrievalMethod" | "entries" | "lastVerified"> & {
    lastVerified?: string | undefined;
  },
): SourceDefinition {
  return {
    ...source,
    connector: "manual",
    retrievalMethod: "manual",
    lastVerified: source.lastVerified ?? VERIFIED_ON,
    entries: [],
  };
}

/* ------------------------------------------------------------- Germany --- */

export const germanyOfficialSources: SourceDefinition[] = [
  {
    key: "de-gesetze-im-internet",
    sourceName: "Gesetze im Internet",
    sourceUrl: "https://www.gesetze-im-internet.de/",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: [
      "working_hours",
      "leave",
      "termination",
      "notice_period",
      "compensation",
      "benefits",
    ],
    connector: "gii_xml",
    retrievalMethod: "api",
    verification: "verified",
    lastVerified: VERIFIED_ON,
    language: "de",
    checkIntervalHours: 24,
    accessNotes:
      'Consolidated federal statutes published by the Federal Ministry of Justice. One small official XML archive per tracked law per check (seven requests). The status line ("Zuletzt geändert durch …") is compared, not the archive timestamp, which changes on rebuilds. Promulgation in the Bundesgesetzblatt remains the authoritative publication.',
    config: {
      documents: [
        {
          id: "arbzg",
          title: "Arbeitszeitgesetz",
          instrumentType: "statute",
          relatedRuleKey: "de.arbzg.time-recording",
        },
        { id: "burlg", title: "Bundesurlaubsgesetz", instrumentType: "statute" },
        { id: "kschg", title: "Kündigungsschutzgesetz", instrumentType: "statute" },
        {
          id: "nachwg",
          title: "Nachweisgesetz",
          instrumentType: "statute",
          relatedRuleKey: "de.nachweisg.dismissal-procedure",
        },
        { id: "milog", title: "Mindestlohngesetz", instrumentType: "statute" },
        { id: "entgfg", title: "Entgeltfortzahlungsgesetz", instrumentType: "statute" },
        { id: "tzbfg", title: "Teilzeit- und Befristungsgesetz", instrumentType: "statute" },
      ],
    },
    entries: [],
  },
  {
    key: "de-bgbl-feed",
    sourceName: "Bundesgesetzblatt Teil I — Verkündungsplattform (RSS)",
    sourceUrl: "https://www.recht.bund.de/",
    sourceType: "official_gazette",
    authorityType: "official_gazette",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation", "benefits"],
    connector: "rss_feed",
    retrievalMethod: "api",
    verification: "verified",
    lastVerified: VERIFIED_ON,
    language: "de",
    checkIntervalHours: 24,
    accessNotes:
      "Official RSS feed of the Federal Law Gazette, Part I (Federal Ministry of Justice). One request per check. Items are matched on their official subject area and title; only matches published in the last 30 days are raised, everything else is recorded and skipped.",
    config: {
      feedUrl: "https://www.recht.bund.de/rss/feeds/rss_bgbl-1.xml",
      matchFields: ["meta:sachgebiet", "title"],
      matchPatterns: [
        "Arbeitsrecht",
        "Arbeitsschutz",
        "\\bArbeitszeit",
        "\\bArbeitnehmer",
        "\\bMindestlohn",
        "\\bUrlaub",
        "\\bKündigung",
        "\\bEntgelt",
        "\\bTeilzeit",
        "\\bBefristung",
        "\\bMutterschutz",
        "\\bEltern(zeit|geld)",
        "\\bNachweisgesetz",
      ],
      typeField: "meta:typ",
      referenceField: "meta:fundstelle",
      recentDays: 30,
    },
    entries: [],
  },
  manual({
    key: "de-bmas",
    sourceName: "Bundesministerium für Arbeit und Soziales",
    sourceUrl: "https://www.bmas.de/",
    sourceType: "ministry",
    authorityType: "ministry",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "compensation", "employee_rights"],
    verification: "verified",
    language: "de",
    accessNotes:
      "Federal Ministry of Labour and Social Affairs: explanations, FAQs and draft legislation. Guidance and drafts are not binding law. No API; reviewed manually.",
  }),
];

/* --------------------------------------------------------------- Spain --- */

export const spainOfficialSources: SourceDefinition[] = [
  {
    key: "es-boe-consolidada",
    sourceName: "BOE — Legislación consolidada (datos abiertos)",
    sourceUrl: "https://www.boe.es/legislacion/",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: [
      "working_hours",
      "leave",
      "termination",
      "notice_period",
      "compensation",
      "remote_work",
      "benefits",
    ],
    connector: "boe_consolidated",
    retrievalMethod: "api",
    verification: "verified",
    lastVerified: VERIFIED_ON,
    language: "es",
    checkIntervalHours: 24,
    accessNotes:
      "BOE open-data API for consolidated legislation (no key). One request per tracked law per check. The consolidated text's update date is compared with the stored snapshot.",
    config: {
      documents: [
        {
          id: "BOE-A-2015-11430",
          title: "Estatuto de los Trabajadores (Real Decreto Legislativo 2/2015)",
          instrumentType: "statute",
        },
        {
          id: "BOE-A-2021-11472",
          title: "Ley 10/2021 de trabajo a distancia",
          instrumentType: "statute",
          relatedRuleKey: "es.trabajo-distancia.allowance",
        },
        {
          id: "BOE-A-2015-11724",
          title: "Ley General de la Seguridad Social (Real Decreto Legislativo 8/2015)",
          instrumentType: "statute",
        },
      ],
    },
    entries: [],
  },
  {
    key: "es-boe-feed",
    sourceName: "BOE — Sección I, Disposiciones generales (RSS)",
    sourceUrl: "https://www.boe.es/rss/",
    sourceType: "official_gazette",
    authorityType: "official_gazette",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation", "benefits"],
    connector: "rss_feed",
    retrievalMethod: "api",
    verification: "verified",
    lastVerified: VERIFIED_ON,
    language: "es",
    checkIntervalHours: 24,
    accessNotes:
      "Official BOE RSS feed for Section I (general provisions). One request per check. The feed lists only the current day's edition, so checks less frequent than daily miss items; the consolidated-legislation API still catches amendments to the tracked laws.",
    config: {
      feedUrl: "https://www.boe.es/rss/boe.php?s=1",
      matchFields: ["title", "description", "category"],
      matchPatterns: [
        "MINISTERIO DE TRABAJO",
        "[Tt]rabajador",
        "[Ll]aboral",
        "[Ee]mpleo",
        "Seguridad Social",
        "[Ss]alario [Mm]ínimo",
        "[Jj]ornada",
        "[Dd]espido",
        "[Vv]acaciones",
      ],
      referencePattern: "Referencia: (BOE-A-\\d{4}-\\d+)",
      recentDays: 7,
    },
    entries: [],
  },
  manual({
    key: "es-mites",
    sourceName: "Ministerio de Trabajo y Economía Social",
    sourceUrl: "https://www.mites.gob.es/",
    sourceType: "ministry",
    authorityType: "ministry",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "compensation", "employee_rights", "remote_work"],
    verification: "verified",
    language: "es",
    accessNotes:
      "Ministry of Labour and Social Economy: guidance, statistics and draft regulations. Not binding law. No API; reviewed manually.",
  }),
  manual({
    key: "es-seg-social",
    sourceName: "Seguridad Social",
    sourceUrl: "https://www.seg-social.es/",
    sourceType: "statutory_body",
    authorityType: "statutory_body",
    jurisdictionLevel: "national",
    legalCategories: ["benefits", "compensation"],
    verification: "verified",
    language: "es",
    accessNotes:
      "Social Security administration: contribution bases and benefits guidance. No API; reviewed manually.",
  }),
];

/* -------------------------------------------------------------- France --- */

export const franceOfficialSources: SourceDefinition[] = [
  manual({
    key: "fr-legifrance-official",
    sourceName: "Légifrance",
    sourceUrl: "https://www.legifrance.gouv.fr/",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: [
      "working_hours",
      "leave",
      "termination",
      "notice_period",
      "compensation",
      "employee_rights",
    ],
    verification: "access_restricted",
    language: "fr",
    availableApi: "Légifrance API on the PISTE portal (OAuth client credentials required)",
    accessNotes:
      "Official site for the Code du travail and the Journal officiel (DILA). Returns HTTP 403 to automated clients. The official PISTE API needs registered OAuth credentials, which are not configured, so this source is reviewed manually.",
  }),
  manual({
    key: "fr-travail-emploi",
    sourceName: "Ministère du Travail",
    sourceUrl: "https://travail-emploi.gouv.fr/",
    sourceType: "ministry",
    authorityType: "ministry",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation"],
    verification: "verified",
    language: "fr",
    accessNotes:
      "Ministry of Labour guidance and announcements. Not binding law. No API; reviewed manually.",
  }),
  manual({
    key: "fr-code-travail-numerique",
    sourceName: "Code du travail numérique",
    sourceUrl: "https://code.travail.gouv.fr/",
    sourceType: "government_guidance",
    authorityType: "government_guidance",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "notice_period", "compensation"],
    verification: "verified",
    language: "fr",
    accessNotes:
      "Ministry of Labour's plain-language explanations linking to the Code du travail and collective agreements. Guidance, not binding law. Reviewed manually.",
  }),
];

/* ------------------------------------------------------------- Ireland --- */

export const irelandOfficialSources: SourceDefinition[] = [
  manual({
    key: "ie-statute-book",
    sourceName: "Irish Statute Book — Acts",
    sourceUrl: "https://www.irishstatutebook.ie/eli/acts.html",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: ["leave", "termination", "notice_period", "compensation", "employee_rights"],
    verification: "verified",
    language: "en",
    accessNotes:
      "Office of the Attorney General: Acts and statutory instruments as enacted. No API or feed; reviewed manually.",
  }),
  manual({
    key: "ie-revised-acts",
    sourceName: "Law Reform Commission — Revised Acts",
    sourceUrl: "https://revisedacts.lawreform.ie/",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: ["leave", "termination", "notice_period", "compensation"],
    verification: "verified",
    language: "en",
    accessNotes:
      "Administrative consolidations of Acts as amended. Not the official text; used to see current wording. Reviewed manually.",
  }),
  manual({
    key: "ie-wrc",
    sourceName: "Workplace Relations Commission",
    sourceUrl: "https://www.workplacerelations.ie/en/",
    sourceType: "regulator",
    authorityType: "regulator",
    jurisdictionLevel: "national",
    legalCategories: ["employee_rights", "leave", "termination", "compensation"],
    verification: "verified",
    language: "en",
    accessNotes:
      "Adjudication decisions, codes of practice and employment-rights guidance. Decisions are regulatory decisions; guidance is not binding law. Reviewed manually.",
  }),
  manual({
    key: "ie-dete",
    sourceName: "Department of Enterprise, Tourism and Employment",
    sourceUrl: "https://enterprise.gov.ie/en/",
    sourceType: "ministry",
    authorityType: "ministry",
    jurisdictionLevel: "national",
    legalCategories: ["employee_rights", "compensation", "leave"],
    verification: "verified",
    language: "en",
    accessNotes:
      "Department responsible for employment-rights legislation (name confirmed on its site). Reviewed manually.",
  }),
  manual({
    key: "ie-gov",
    sourceName: "gov.ie — Government of Ireland",
    sourceUrl: "https://www.gov.ie/",
    sourceType: "government_guidance",
    authorityType: "government_guidance",
    jurisdictionLevel: "national",
    legalCategories: ["employee_rights", "leave", "compensation"],
    verification: "access_restricted",
    language: "en",
    accessNotes:
      "Government publications and press releases. Returns HTTP 403 to automated clients; reviewed manually.",
  }),
];

/* ----------------------------------------------------------- Netherlands --- */

export const netherlandsOfficialSources: SourceDefinition[] = [
  {
    key: "nl-wettenbank",
    sourceName: "Wettenbank — wetten.overheid.nl",
    sourceUrl: "https://wetten.overheid.nl/",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: [
      "working_hours",
      "leave",
      "probation",
      "termination",
      "notice_period",
      "compensation",
    ],
    connector: "bwb_manifest",
    retrievalMethod: "api",
    verification: "verified",
    lastVerified: VERIFIED_ON,
    language: "nl",
    checkIntervalHours: 24,
    accessNotes:
      "Consolidated legislation from the KOOP repository behind wetten.overheid.nl. One manifest request per tracked regulation per check; a new latest consolidated version is recorded with its official in-force date.",
    config: {
      documents: [
        {
          id: "BWBR0005290",
          title: "Burgerlijk Wetboek Boek 7",
          instrumentType: "statute",
          relatedRuleKey: "nl.bw7-652.probation-limit",
        },
        { id: "BWBR0007671", title: "Arbeidstijdenwet", instrumentType: "statute" },
        {
          id: "BWBR0002638",
          title: "Wet minimumloon en minimumvakantiebijslag",
          instrumentType: "statute",
        },
        { id: "BWBR0010346", title: "Arbeidsomstandighedenwet", instrumentType: "statute" },
      ],
    },
    entries: [],
  },
  manual({
    key: "nl-officiele-bekendmakingen",
    sourceName: "Officiële bekendmakingen — Staatsblad en Staatscourant",
    sourceUrl: "https://www.officielebekendmakingen.nl/",
    sourceType: "official_gazette",
    authorityType: "official_gazette",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation"],
    verification: "verified",
    language: "nl",
    availableApi: "KOOP SRU search service for official publications",
    accessNotes:
      "Official gazettes. A search API exists but is not integrated; amendments to the tracked laws are caught through the Wettenbank instead. Reviewed manually.",
  }),
  manual({
    key: "nl-szw",
    sourceName: "Ministry of Social Affairs and Employment",
    sourceUrl: "https://www.government.nl/ministries/ministry-of-social-affairs-and-employment",
    sourceType: "ministry",
    authorityType: "ministry",
    jurisdictionLevel: "national",
    legalCategories: ["compensation", "working_hours", "leave", "employee_rights"],
    verification: "verified",
    language: "en",
    accessNotes:
      "Ministry pages on Government.nl, including minimum-wage announcements and policy. Not binding law. Reviewed manually.",
  }),
  manual({
    key: "nl-government",
    sourceName: "Government of the Netherlands — Rijksoverheid",
    sourceUrl: "https://www.rijksoverheid.nl/",
    sourceType: "government_guidance",
    authorityType: "government_guidance",
    jurisdictionLevel: "national",
    legalCategories: ["employee_rights", "leave", "compensation"],
    verification: "verified",
    language: "nl",
    accessNotes:
      "Dutch-language government guidance (the English site is Government.nl). Not binding law. Reviewed manually.",
  }),
];

/* ------------------------------------- sources-only registries (no rules) --- */

function sourcesOnly(
  countryCode: string,
  name: string,
  sources: SourceDefinition[],
  notes: string[] = [],
): JurisdictionPack {
  return {
    countryCode,
    name,
    rulePackVersion: `${countryCode.toLowerCase()}-sources-2026.10`,
    rules: [],
    coverageNotes: [
      "Official sources are registered for monitoring. No verified rules exist, so contracts here are not assessed.",
      ...notes,
    ],
    sources,
  };
}

export const austriaSources = sourcesOnly("AT", "Austria", [
  manual({
    key: "at-ris",
    sourceName: "Rechtsinformationssystem des Bundes (RIS)",
    sourceUrl: "https://www.ris.bka.gv.at/",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation"],
    verification: "access_restricted",
    language: "de",
    availableApi: "RIS OGD API v2.6 (data.bka.gv.at) — responds; not integrated",
    accessNotes:
      "Federal Chancellery legal information system. The website answers automated clients with a security check; the open-data API works but is not yet integrated. Reviewed manually.",
  }),
  manual({
    key: "at-sozialministerium",
    sourceName: "Bundesministerium für Arbeit, Soziales, Gesundheit, Pflege und Konsumentenschutz",
    sourceUrl: "https://www.sozialministerium.gv.at/",
    sourceType: "ministry",
    authorityType: "ministry",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "employee_rights"],
    verification: "verified",
    language: "de",
    accessNotes: "Ministry responsible for labour law. Not binding law. Reviewed manually.",
  }),
]);

export const belgiumSources = sourcesOnly(
  "BE",
  "Belgium",
  [
    manual({
      key: "be-moniteur",
      sourceName: "Moniteur belge / Belgisch Staatsblad (Justel)",
      sourceUrl: "https://www.ejustice.just.fgov.be/",
      sourceType: "official_gazette",
      authorityType: "official_gazette",
      jurisdictionLevel: "national",
      legalCategories: ["working_hours", "leave", "termination", "notice_period", "compensation"],
      verification: "verified",
      language: "fr",
      accessNotes:
        "Official Journal and consolidated legislation (FPS Justice). No API; reviewed manually.",
    }),
    manual({
      key: "be-spf-emploi",
      sourceName: "SPF Emploi, Travail et Concertation sociale",
      sourceUrl: "https://emploi.belgique.be/",
      sourceType: "ministry",
      authorityType: "ministry",
      jurisdictionLevel: "national",
      legalCategories: ["working_hours", "leave", "termination", "employee_rights"],
      verification: "verified",
      language: "fr",
      accessNotes:
        "Federal Public Service Employment: guidance and joint-committee information. Not binding law. Reviewed manually.",
    }),
  ],
  ["Regional and community competences are not registered."],
);

export const czechiaSources = sourcesOnly("CZ", "Czechia", [
  manual({
    key: "cz-e-sbirka",
    sourceName: "e-Sbírka",
    sourceUrl: "https://e-sbirka.gov.cz/",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation"],
    verification: "verified",
    language: "cs",
    accessNotes: "Official Collection of Laws. Reviewed manually.",
  }),
  manual({
    key: "cz-mpsv",
    sourceName: "Ministerstvo práce a sociálních věcí",
    sourceUrl: "https://mpsv.gov.cz/",
    sourceType: "ministry",
    authorityType: "ministry",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "compensation"],
    verification: "verified",
    language: "cs",
    accessNotes: "Ministry of Labour and Social Affairs. Not binding law. Reviewed manually.",
  }),
]);

export const denmarkSources = sourcesOnly("DK", "Denmark", [
  manual({
    key: "dk-retsinformation",
    sourceName: "Retsinformation",
    sourceUrl: "https://www.retsinformation.dk/",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation"],
    verification: "verified",
    language: "da",
    availableApi: "Retsinformation API (api.retsinformation.dk) — responds; not integrated",
    accessNotes:
      "Official legal information system. Reviewed manually until the API is integrated.",
  }),
  manual({
    key: "dk-bm",
    sourceName: "Beskæftigelses- og Ligestillingsministeriet",
    sourceUrl: "https://bm.dk/",
    sourceType: "ministry",
    authorityType: "ministry",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "employee_rights"],
    verification: "verified",
    language: "da",
    accessNotes:
      "Ministry responsible for employment (name as shown on its site). Much Danish employment regulation sits in collective agreements, which are not registered. Reviewed manually.",
  }),
]);

export const finlandSources = sourcesOnly("FI", "Finland", [
  manual({
    key: "fi-finlex",
    sourceName: "Finlex",
    sourceUrl: "https://www.finlex.fi/",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation"],
    verification: "verified",
    language: "fi",
    availableApi: "Finlex open data API (opendata.finlex.fi) — responds; not integrated",
    accessNotes:
      "Ministry of Justice legislation database. Reviewed manually until the API is integrated.",
  }),
  manual({
    key: "fi-tem",
    sourceName: "Ministry of Economic Affairs and Employment (TEM)",
    sourceUrl: "https://tem.fi/",
    sourceType: "ministry",
    authorityType: "ministry",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "employee_rights"],
    verification: "access_restricted",
    language: "fi",
    accessNotes: "Returns a bot challenge (HTTP 403) to automated clients; reviewed manually.",
  }),
]);

export const italySources = sourcesOnly("IT", "Italy", [
  manual({
    key: "it-normattiva",
    sourceName: "Normattiva",
    sourceUrl: "https://www.normattiva.it/",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation"],
    verification: "verified",
    language: "it",
    accessNotes: "Official consolidated legislation portal. Reviewed manually.",
  }),
  manual({
    key: "it-gazzetta",
    sourceName: "Gazzetta Ufficiale della Repubblica Italiana",
    sourceUrl: "https://www.gazzettaufficiale.it/",
    sourceType: "official_gazette",
    authorityType: "official_gazette",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation"],
    verification: "verified",
    language: "it",
    accessNotes: "Official gazette. Reviewed manually.",
  }),
  manual({
    key: "it-lavoro",
    sourceName: "Ministero del Lavoro e delle Politiche Sociali",
    sourceUrl: "https://www.lavoro.gov.it/",
    sourceType: "ministry",
    authorityType: "ministry",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "employee_rights", "compensation"],
    verification: "verified",
    language: "it",
    accessNotes:
      "Ministry of Labour. National collective agreements (CCNL), which govern much of Italian employment, are not registered. Reviewed manually.",
  }),
]);

export const polandSources = sourcesOnly("PL", "Poland", [
  manual({
    key: "pl-isap",
    sourceName: "ISAP — Internetowy System Aktów Prawnych (Sejm)",
    sourceUrl: "https://isap.sejm.gov.pl/",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation"],
    verification: "access_restricted",
    language: "pl",
    availableApi: "Sejm ELI API (api.sejm.gov.pl/eli) — responds; not integrated",
    accessNotes:
      "Sejm legal acts database. The website redirects automated clients without completing; the ELI API works but is not yet integrated. Reviewed manually.",
  }),
  manual({
    key: "pl-mrpips",
    sourceName: "Ministerstwo Rodziny, Pracy i Polityki Społecznej",
    sourceUrl: "https://www.gov.pl/web/rodzina",
    sourceType: "ministry",
    authorityType: "ministry",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "compensation"],
    verification: "verified",
    language: "pl",
    accessNotes:
      "Ministry of Family, Labour and Social Policy. Not binding law. Reviewed manually.",
  }),
]);

export const portugalSources = sourcesOnly("PT", "Portugal", [
  manual({
    key: "pt-dre",
    sourceName: "Diário da República",
    sourceUrl: "https://diariodarepublica.pt/",
    sourceType: "official_gazette",
    authorityType: "official_gazette",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation", "remote_work"],
    verification: "verified",
    language: "pt",
    accessNotes: "Official gazette and consolidated legislation. Reviewed manually.",
  }),
  manual({
    key: "pt-act",
    sourceName: "Autoridade para as Condições do Trabalho (ACT)",
    sourceUrl: "https://portal.act.gov.pt/",
    sourceType: "regulator",
    authorityType: "regulator",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "employee_rights"],
    verification: "verified",
    language: "pt",
    accessNotes: "Labour inspectorate: guidance and enforcement information. Reviewed manually.",
  }),
]);

export const swedenSources = sourcesOnly("SE", "Sweden", [
  manual({
    key: "se-riksdagen",
    sourceName: "Sveriges riksdag — Svensk författningssamling",
    sourceUrl: "https://www.riksdagen.se/",
    sourceType: "legislature",
    authorityType: "legislature",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours", "leave", "termination", "compensation"],
    verification: "verified",
    language: "sv",
    availableApi: "Riksdagen open data API (data.riksdagen.se) — responds; not integrated",
    accessNotes:
      "Swedish Code of Statutes as published by the Riksdag. Reviewed manually until the API is integrated.",
  }),
  manual({
    key: "se-regeringen",
    sourceName: "Regeringskansliet",
    sourceUrl: "https://www.regeringen.se/",
    sourceType: "ministry",
    authorityType: "ministry",
    jurisdictionLevel: "national",
    legalCategories: ["employee_rights", "working_hours"],
    verification: "verified",
    language: "sv",
    accessNotes:
      "Government Offices: bills, inquiries and ordinances. Bills and inquiries are proposals, not law. Reviewed manually.",
  }),
  manual({
    key: "se-av",
    sourceName: "Arbetsmiljöverket",
    sourceUrl: "https://www.av.se/",
    sourceType: "regulator",
    authorityType: "regulator",
    jurisdictionLevel: "national",
    legalCategories: ["working_hours"],
    verification: "verified",
    language: "sv",
    accessNotes:
      "Swedish Work Environment Authority: provisions and guidance on working conditions. Collective agreements are not registered. Reviewed manually.",
  }),
]);

export const SOURCES_ONLY_PACKS: JurisdictionPack[] = [
  austriaSources,
  belgiumSources,
  czechiaSources,
  denmarkSources,
  finlandSources,
  italySources,
  polandSources,
  portugalSources,
  swedenSources,
];
