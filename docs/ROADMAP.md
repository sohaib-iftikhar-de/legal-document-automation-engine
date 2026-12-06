# Roadmap

Where the prototype stands, and what it would take to make it production-ready.

## Built

| Area | What works |
|---|---|
| Forms | FL Divorce 200 (Summons), FL Divorce 201 (Petition), FL All Family 140 (Parenting Plan with Attachments A, B, C, R) |
| Build pipeline | Guarded tagging of the official `.docx`; footer revision check; classifier (A-docx / A-pdf / B); protected sources refused |
| Run-time pipeline | Matter validation; form-set resolution; attachment assembly by the form's own rules; protection-order override; rendering that refuses unresolved values |
| Validation | Content, fidelity (format and structural drift) and output-only assertions, each proved by sabotage tests |
| Governance | PostgreSQL form registry; human approval of every new revision; hash checks on load; all revisions retained; receipts with SHA-256 provenance |
| Currency | Held revisions compared with a saved courts-index snapshot; newer revisions reported, never auto-published |
| Integration | REST API with OpenAPI contract; synchronous documents and a durable job queue for filing packages; S3-compatible storage; reference Salesforce field map |

## Next

| Step | Why |
|---|---|
| Salesforce reader | Replace caller-supplied matters with records mapped through `src/mapping/salesforce.ts`, adapted to the target org |
| Intake readiness gates | Refuse generation until intake certification flags are set |
| FL All Family 130 / 131 | Child Support Order and Financial Declaration; needs the official files and a calculation engine (built or external) |
| Live form monitor | Replace the saved snapshot with the courts' index and change notifications |
| PDF output | Conversion (for example LibreOffice headless or Gotenberg) for e-filing and e-signature |
| Document management and e-signature | Deposit generated documents and route them for signature |
| Authentication | Replace the shared API key with the platform's identity provider |
| Attorney review cycle | Review generated output form by form, starting with the Summons, before any filing |

## Beyond Washington

The design extends to other states without changing the core: caption variants are declared per
form, the canonical matter stays state-neutral, every field is classified (DATA / DERIVED / ATTORNEY /
COURT / GAP) before tagging, and states without fillable official sources use reconstruction (mode B).

## Boundary

The engine removes transcription, inconsistency and manual document assembly. It does not make
legal decisions: findings, schedules and requests stay with the attorney.
