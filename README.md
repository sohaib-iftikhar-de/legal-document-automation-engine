# Legal Document Automation Engine

> **Prototype.** A working proof of concept on synthetic data: not deployed, not connected to a live
> CRM, and no output has been reviewed by an attorney. See [Limitations](#limitations) and the
> [roadmap](docs/ROADMAP.md).

![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![Node.js 22](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-336791?logo=postgresql&logoColor=white)
![S3](https://img.shields.io/badge/storage-S3%20%2F%20MinIO-569A31?logo=amazons3&logoColor=white)

Fills **official Washington State family law court forms** from one structured matter record, and
returns each form with proof that it is correct: which court revision it was filled from, which
attachments were included and the rule that decided it, and three independent validation verdicts.

The engine works on the court's own `.docx` files, unmodified. It does not rebuild the forms or
approximate them. The filled document has the same pages, tables, sections and footers as the blank
one, plus the values.

**Deterministic by design.** There is no AI in the generation path. The same matter and form revision
always produce the same bytes, and every value on the page traces back to one field in the record
or one written rule.

**Scope is deliberate.** The engine fills only what is plainly data (names, county, dates, children)
or follows from a rule printed on the form itself ("Complete Attachment A"). Anything that needs
legal judgment is left blank for the attorney and listed as such. See [Field classes](#field-classes).

## Forms covered

| Form | Title | Court revision | Fields filled |
|---|---|---|---|
| FL Divorce 200 | Summons: Notice about a Marriage or Domestic Partnership | 09/2026 | 12 |
| FL Divorce 201 | Petition for Divorce (Dissolution) | 01/2023 | 57 |
| FL All Family 140 | Parenting Plan, with Attachments A, B, C and R | 07/2025 | 30 |

The blank forms are the public mandatory forms published by the Washington Courts
([courts.wa.gov/forms](https://www.courts.wa.gov/forms/)), stored unmodified in `forms/source/`.
Their SHA-256 is recorded at build time and checked on every load.

**Which forms a matter needs** (the "form set") follows from the matter: the petitioner's side files
the Summons and the Petition; a Parenting Plan is added when there are dependent children. The
respondent's lawyer does not serve a Summons, so the engine refuses to produce one for that side.

## How it works: two pipelines

```
BUILD-TIME  (runs when the court publishes a new revision of a form)

  forms/source/*.docx       official court form, never hand-edited
        │
        ▼  tag plan (src/forms/*.ts): WHERE each value goes; every anchor is the text a person sees
  tagger ── check the revision printed in every footer ("Mandatory Form (07/2025)") matches the plan
        │   resolve every anchor on the pristine form; each must match exactly once
        │   verify every field appears exactly once in the result
        ▼
  tagged form + build record (SHA-256 of source and tagged file, field list with classes)
        │
        ▼
  PostgreSQL registry: status = pending_approval   ◄── a person approves before first use


RUN-TIME  (every document)

  matter (JSON) ── validate: every missing or invalid field named at once, contradictions refused
        │
        ▼
  does this form apply to this matter?  (Summons only for the petitioner's side, Plan only with children)
        │
        ▼
  attachments: decided by RCW-backed rules printed on the form ─► remove whole Word sections
        │                                                         (content + its own footer)
        ▼
  render values ── a field with no value refuses, never prints a blank where a value was expected
        │
        ▼
  validate: content · fidelity to the official form · assertions on the output alone
        │
        ▼
  .docx + receipt (form revision, hashes, attachments kept/removed, verdicts)
```

## Attachment rules (FL All Family 140)

The Parenting Plan carries four attachments, each a run of Word sections with its own footer
("Attachment A: Limitations p. 1 of 8"). Which ones belong in the filed plan follows from the form's
own instructions, applied to the findings the attorney enters:

| Attachment | Included when | From the form |
|---|---|---|
| A: Limitations | any finding in 3.a, 3.b or 3.c | "Complete Attachment A" (RCW 26.09.191) |
| B: Sex Offense or Sexual Abuse of a Child | the 3.c finding | "Complete Attachments A and B" |
| C: Supervised Visitation Rules | supervised visitation ordered | needs a limitation; refused without one (an open legal question, see Limitations) |
| R: Residential Schedule | parenting time is a residential schedule | section 5 |
| **all four** | **a protection-order proceeding** (`parentingPlan.protectionOrderProceeding`) | the firm files the plan whole: "we can't condense and remove anything" |

One function decides which attachments apply (`attachmentsApply` in `src/domain/derivations.ts`).
Both assembly and the section 3 and 5 checkboxes read from it, so the document cannot say
"Complete Attachment A" and then leave A out. The validator checks that independently on the
finished document.

**Protection-order override.** In a protection-order proceeding nothing is removed. The section 3
boxes still state the attorney's findings; only the assembly changes. The receipt and the
`X-Assembly-Override` header say `protection-order`. Layer 3 then checks a one-way rule: a box that
says an attachment applies needs it present, and no attachment may be missing. A matter flagged as a
protection-order proceeding with no protection order requested or in place is refused as a contradiction.

Removing an attachment removes its section break too. If the removed attachment was the last one,
the document's final section properties move to the last remaining section. Otherwise Word keeps an
empty page that still carries the removed attachment's footer.

## Field classes

Every blank and box on a form is in one class. Only the first two are ever automated.

| Class | Meaning | Example |
|---|---|---|
| **DATA** | straight from the matter record | county, party names, marriage date, children |
| **DERIVED** | computed by a written rule | Petitioner/Respondent from the side represented; which limitation box; which attachments |
| **ATTORNEY** | needs legal judgment: left blank | custodian designation, decision-making, everything inside the attachments |
| **COURT** | completed by the clerk or judge | findings, order signature; the case number before filing |
| **GAP** | plainly data, but the record doesn't carry it yet | the court's filing address |

`GET /v1/forms/:id/fields` returns this contract for any form: every automated field with its source,
and every manual field with the reason it is manual.

## What it guarantees, and how

| Guarantee | Enforced by |
|---|---|
| A value is never written in the wrong place | anchors are visible form text and must match exactly one paragraph; checkboxes are matched by their label, even when several share a line; a field is never claimed twice |
| A new court revision is never filled with the old plan | the revision printed in every footer must equal the plan's; a mismatch stops the build |
| A built form is never used before a person reviews it | registry status `pending_approval` until `POST …/approve` with a named approver |
| What was approved is what is used | source and tagged files are hash-checked on every load |
| No half-filled form | the matter is checked first; a missing value refuses (`UNRESOLVED_VALUES`) instead of printing a blank |
| Empty fill-in lines stay usable | a field with no value yet (a case number before filing) keeps the form's own underlined blank |
| The document agrees with itself | attachment decisions and the boxes that mention them come from one rule, and the output is checked for agreement |
| Too much data is refused, not truncated | more children than the form has rows returns `TABLE_OVERFLOW` |
| Any document can be traced and reproduced | the receipt names the form revision and hashes; all revisions are kept |
| No personal data in logs or receipts | receipts identify the matter by `matterId` only |

## Three validation layers

Run on every generated document:

1. **Content.** No field tag left unrendered.
2. **Fidelity.** Page size and margins match the official form. Paragraph, table, row and section
   counts equal the official form minus exactly the removed attachments.
3. **Assertions.** These read the output alone: each kept attachment's heading appears once and its
   footer is used by a section; each removed one's heading and footer are gone (no orphan pages);
   the main-body boxes that point to an attachment agree with whether it is there.

Layer 2 uses the same attachment boundaries as assembly, so on its own it could pass a mistake made
the same way on both sides. Layer 3 cannot. The sabotage tests break correct documents on purpose and
check that the right layer catches each defect.

## API

| Method | Path | |
|---|---|---|
| GET | `/v1/forms` | catalog: current and pending revisions, attachments |
| GET | `/v1/forms/:id/versions` | every registered revision |
| GET | `/v1/forms/:id/fields` | field contract: automated (DATA/DERIVED) and manual (ATTORNEY/COURT/GAP) |
| POST | `/v1/forms/:id/versions/:revision/approve` | `{ "approvedBy": "…" }` |
| POST | `/v1/form-sets/resolve` | `{ matter }` → which forms this matter needs, and which attachments |
| POST | `/v1/documents/preview` | `{ formId, matter }` → attachment decisions, no document |
| POST | `/v1/documents` | `{ formId, matter, revision? }` → the `.docx`, evidence in headers |
| GET | `/v1/documents/:id` | stored receipt |
| GET | `/v1/documents/:id/content` | stored `.docx` |
| POST | `/v1/jobs` | `{ matter }` → 202; a worker generates the whole form set |
| GET | `/v1/jobs/:id` | job status and the documents produced |
| GET | `/v1/ready` | every form has an approved, intact revision |
| GET | `/v1/forms/:id` | one form: plan revision, rendering mode, attachments, every registered revision |
| POST | `/v1/forms/classify` | raw form file → rendering mode `A-docx` / `A-pdf` / `B` (see below) |
| GET | `/v1/forms-currency` | held revisions against the courts index (saved snapshot, not live) |
| GET | `/v1/mapping` | Salesforce → canonical matter field map, with fill-rate evidence |
| GET | `/v1/limitations` | what the engine does not do |
| GET | `/v1/openapi.json` | the API contract (a test keeps it in step with the routes) |

Response headers on `POST /v1/documents`: `X-Form-Revision`, `X-Assembly-Kept`, `X-Assembly-Removed`,
`X-Assembly-Override`, `X-Validation-Content`, `X-Validation-Format`, `X-Validation-Structural-Drift`
(format and drift together are the fidelity layer, also given as `X-Validation-Fidelity`),
`X-Validation-Attachment-Content` (= `X-Validation-Assertions`), `X-Source-Sha256`, `X-Output-Sha256`,
`X-Receipt-Id`. `X-Attachments-Kept` / `X-Attachments-Removed` are kept as aliases.

Refusals are JSON `{ error: { code, message, details } }`:

| Code | Status | When |
|---|---|---|
| `MATTER_INCOMPLETE` / `MATTER_INVALID` | 422 | every problem listed with its path |
| `FORM_NOT_APPLICABLE` | 422 | e.g. a Summons for the respondent's side |
| `TABLE_OVERFLOW` | 422 | more children than the form has rows |
| `FORM_NOT_READY` | 503 | no approved revision |
| `FORM_INTEGRITY` | 500 | stored form files don't match their recorded hashes |
| `VALIDATION_FAILED` | 500 | a validation layer failed; the document is not returned |
| `FILE_REQUIRED` | 400 | `POST /v1/forms/classify` with an empty body |

### Rendering modes and the form classifier

| Mode | When | How |
|---|---|---|
| **A-docx** | the court publishes the `.docx` | populate the official file in place (all of Washington) |
| A-pdf | a fillable, unencrypted AcroForm PDF | fill its fields in place (not built) |
| B | secured, flattened, or no usable source | reconstruct, with the official form as the specification (not built) |

`src/build/classify.ts` decides the mode, and the build refuses any source that is not A-docx
(`SOURCE_NOT_FILLABLE_IN_PLACE`). **Protection is never stripped:** a protected `.docx` or an encrypted
PDF is a reconstruction case, not a bypass case. Washington's PDFs are flat (no form fields), so the
`.docx` is the only usable source. PDFs are read at byte level; when compressed object streams could
hide form fields, the classifier answers "cannot tell" (`mode: null`) instead of guessing.

### Form currency

The firm holding its own templates means keeping them current is the firm's job. `GET /v1/forms-currency`
compares each approved revision with the courts index (`current`, `behind`, `ahead-of-snapshot`,
`not-approved`, `not-in-index`). A newer court revision is only reported. It is built, reviewed and
approved by a person, never published automatically. Today the index is a saved snapshot
(`forms/courts-index.snapshot.json`); a live feed is planned.

### Salesforce field map

Salesforce is the matter system of record and the first consumer. `src/mapping/salesforce.ts` maps
each canonical matter path to its Salesforce source, as found in a sample legal-matter org (synthetic
data: schema, types and aggregate counts). Each entry is `measured`, `exists`, `unconfirmed` (with
the role that can settle it), `gap` or `attorney-input`. API names are illustrative: adapt them to
your org. Lessons that look right in the schema and are wrong in the data are recorded as superseded:

| | Use | Not |
|---|---|---|
| WSBA number | `Matters__c.Primary_Attorney__r.Bar_Number__c`, Text(20), 647 of 647 | `Matters__c.Bar_Number__c`: a Number, empty on all 13,259 matters |
| County | `Matters__c.County__c`, 85% of WA matters | `Venue_CO__c`: 6%, the Colorado venue field |
| Washington matters | `Office__r.State__c = 'WASHINGTON'` (647) | `Matters__c.State__c` (1) |

`GET /v1/forms/:id/fields` lists the Salesforce sources behind every automated field, and a test
requires every DATA field on every form to have a map entry. The reader that applies the map is not
built yet; callers supply the canonical matter.

### The matter record

One source-neutral record per case (`src/domain/matter.ts`). It speaks in the firm's terms (our
client / the other party), and Petitioner and Respondent are derived from which side the firm
represents. A practice-management system or CRM maps into this record; forms never see upstream
field names. Contradictions are refused, for example children without a parenting plan, supervised
visitation without a limitation finding, a protection-order proceeding without a protection order,
or separation before the marriage date. The WSBA number must be a string ("054321" keeps its zero).
Five sample matters are in `fixtures/matters/`. All names in them are invented.

## Run it

```bash
docker compose up -d postgres minio
npm ci
cp .env.example .env
npm run build:forms -- --approve-as "Your Name"   # tag, register and (locally) approve the forms
npm start                                         # http://localhost:3000

curl -s localhost:3000/v1/form-sets/resolve -H 'content-type: application/json' \
  -d "{\"matter\": $(cat fixtures/matters/petitioner-limitations-supervised-pierce.json)}"

curl -s localhost:3000/v1/documents -H 'content-type: application/json' -o plan.docx -D - \
  -d "{\"formId\": \"fl_all_family_140\", \"matter\": $(cat fixtures/matters/petitioner-limitations-supervised-pierce.json)}"
```

Without a database, `npm run generate` fills every form each sample matter needs and writes the
documents and receipts to `samples/` for review in Word.

### Tests

```bash
npm run typecheck
npm test                              # needs PostgreSQL (TEST_DATABASE_URL)
S3_TEST_ENDPOINT=http://localhost:5055 npm test   # also against an S3-compatible server
```

146 tests (145 run without an S3 server) cover: tagging each form and refusing on a changed form, an
ambiguous anchor, a new court revision or a protected source; every sample matter through every form
it needs; the attachment rules for every combination of findings, and the protection-order override;
all 16 keep/remove combinations of A, B, C and R (headings, footers, bookmarks, no orphan sections);
each validation layer catching a defect planted on purpose; children landing in the right cells on
both table layouts; refusals; determinism; the classifier; the Salesforce map (corrections applied,
every DATA field mapped, every path real); form currency; and the API against real PostgreSQL,
including approval, revisions, the job queue under parallel workers, tamper detection, and an
OpenAPI document that must list exactly the routes served.

## Project layout

```
forms/source/          official court forms, unmodified
forms/courts-index.snapshot.json   saved courts-index revisions for the currency check
src/build/             tag plans, the form classifier and the tagger (build-time)
src/forms/             one file per court form: plan, attachments, applicability, values, manual fields
src/domain/            matter schema and derivations (one function per legal fact)
src/runtime/           assembly, rendering, validation (run-time)
src/mapping/           Salesforce -> canonical matter field map
src/db/  src/storage/  registry (PostgreSQL) and blob storage (local or S3)
src/jobs/              durable job queue (FOR UPDATE SKIP LOCKED)
src/api/               REST API and its OpenAPI contract
fixtures/matters/      sample matters (invented people)
test/                  unit, sabotage and integration tests
```

## Limitations

- **Not legal advice, and not a substitute for attorney review.** Every generated form needs review
  before filing. The engine is not affiliated with the Washington Courts.
- No attorney has reviewed any output yet, and the form-set rules have no attorney sign-off.
- Covers three forms. FL All Family 130 (Child Support Order) and 131 (Financial Declaration) are not
  wired: they need the official `.docx` files and a child support calculation engine. Each new form needs its
  own tag plan, and the build refuses to guess.
- Not connected to Salesforce: the field map describes a sample org, and the reader is not built.
- Supervised visitation without a limitation finding is refused. Whether it is ever appropriate is an
  open legal question; the rule changes only on a legal review's answer.
- Form currency runs against a saved snapshot of the courts index, not the live index.
- Fills `.docx` only. Filing usually needs PDF; conversion is left to the filing step.
- The court's filing address (Summons) is a known GAP: it needs a maintained table of county clerk addresses.
- Fields inside the attachments are ATTORNEY fields by design. The engine decides which attachments
  exist, not what they say.
- The full list is served at `GET /v1/limitations`.
- Page layout was checked by rendering with LibreOffice. Font substitution there can move page breaks
  compared with Word, on the blank forms as much as on the filled ones.

## License

MIT for the code. The court forms in `forms/source/` are public forms of the Washington Courts.
