/**
 * The API contract, served at GET /v1/openapi.json. A test checks that every route the
 * app serves is listed here and that nothing listed here is missing from the app.
 */
const json = (description: string) => ({ description, content: { "application/json": {} } });
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const matterBody = (extra: Record<string, unknown> = {}) => ({
  required: true,
  content: { "application/json": { schema: { type: "object", required: ["matter", ...Object.keys(extra)], properties: { matter: { type: "object" }, ...extra } } } },
});
const refusal = json("refusal: { error: { code, message, details } }");
const id = (name: string) => ({ name, in: "path", required: true, schema: { type: "string" } });

export const OPENAPI = {
  openapi: "3.1.0",
  info: {
    title: "Legal Document Automation Engine",
    version: "1.0.0",
    description: "Fills official Washington family law court forms from one canonical matter record, with evidence. Deterministic: no AI in the generation path.",
  },
  paths: {
    "/health": { get: { summary: "Liveness", responses: { 200: json("ok") } } },
    "/v1/ready": { get: { summary: "Every form has an approved, intact revision", responses: { 200: json("ready"), 503: json("not ready") } } },
    "/v1/openapi.json": { get: { summary: "This contract", responses: { 200: json("OpenAPI document") } } },
    "/v1/limitations": { get: { summary: "What the engine does not do", responses: { 200: json("declared limitations") } } },
    "/v1/mapping": { get: { summary: "Salesforce to canonical matter field map, with fill-rate evidence", responses: { 200: json("field map") } } },
    "/v1/forms": { get: { summary: "Catalog: current and pending revisions, attachments", responses: { 200: json("forms") } } },
    "/v1/forms-currency": { get: { summary: "Are the held revisions still the court's current ones (against a saved index snapshot)", responses: { 200: json("currency report") } } },
    "/v1/forms/classify": {
      post: {
        summary: "Rendering mode of a court form file: A-docx, A-pdf or B (reconstruct)",
        requestBody: { required: true, content: { "application/octet-stream": {} } },
        responses: { 200: json("classification"), 400: refusal },
      },
    },
    "/v1/forms/{id}": { get: { summary: "One form: plan, attachments, revisions", parameters: [id("id")], responses: { 200: json("form"), 404: refusal } } },
    "/v1/forms/{id}/versions": { get: { summary: "Every registered revision", parameters: [id("id")], responses: { 200: json("versions"), 404: refusal } } },
    "/v1/forms/{id}/fields": {
      get: { summary: "Field contract: automated (DATA / DERIVED, with Salesforce sources) and manual (ATTORNEY / COURT / GAP)", parameters: [id("id")], responses: { 200: json("field contract"), 404: refusal } },
    },
    "/v1/forms/{id}/versions/{revision}/approve": {
      post: {
        summary: "A named person approves a built revision before first use",
        parameters: [id("id"), id("revision")],
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["approvedBy"], properties: { approvedBy: { type: "string" } } } } } },
        responses: { 200: json("approved"), 404: refusal, 409: refusal, 422: refusal },
      },
    },
    "/v1/form-sets/resolve": { post: { summary: "Which forms this matter needs, and which attachments", requestBody: matterBody(), responses: { 200: json("form set"), 422: refusal } } },
    "/v1/documents/preview": {
      post: { summary: "Dry run: attachment decisions, no document", requestBody: matterBody({ formId: { type: "string" } }), responses: { 200: json("preview"), 404: refusal, 422: refusal } },
    },
    "/v1/documents": {
      post: {
        summary: "Synchronous: generate one form",
        requestBody: matterBody({ formId: { type: "string" }, revision: { type: "string" } }),
        responses: {
          201: {
            description: "the document; evidence in X-Form-Revision, X-Assembly-*, X-Validation-*, X-Source-Sha256, X-Output-Sha256, X-Receipt-Id",
            content: { [DOCX]: {} },
          },
          404: refusal, 422: refusal, 500: refusal, 503: refusal,
        },
      },
    },
    "/v1/documents/{id}": { get: { summary: "Stored receipt", parameters: [id("id")], responses: { 200: json("receipt"), 404: refusal } } },
    "/v1/documents/{id}/content": { get: { summary: "Stored .docx", parameters: [id("id")], responses: { 200: { description: "document", content: { [DOCX]: {} } }, 404: refusal } } },
    "/v1/jobs": { post: { summary: "Asynchronous: the matter's whole form set", requestBody: matterBody(), responses: { 202: json("accepted"), 422: refusal } } },
    "/v1/jobs/{id}": { get: { summary: "Job status and the documents produced", parameters: [id("id")], responses: { 200: json("job"), 404: refusal } } },
  },
} as const;
