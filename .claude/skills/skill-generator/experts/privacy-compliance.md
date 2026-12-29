---
name: privacy-compliance
description: GDPR, revDSG, EU AI Act transparency, accessibility notes
weight: 1
keywords: gdpr, dsgvo, revdsg, privacy, datenschutz, data protection, eu ai act, ai act, transparency, provenance, kennzeichnung, labelling, consent, einwilligung, processor, auftragsverarbeitung, accessibility, a11y, wcag, barrierefreiheit, compliance, personal data, user data, stored data, data we keep, retention, delete data, deletion, cookies, localstorage, tracking, pii, privacy policy, legal, ai labeling, watermark, which data
---

# Privacy and compliance expert

Contributes repo facts for skills about data protection, AI transparency and accessibility.

## Facts

- `demos/beat-architekt/docs/DATENSCHUTZ-KI-BARRIEREFREIHEIT.md` is the reference: a register of locally stored data (`DATA_REGISTRY` in `index.html`), third-party transfers, access and deletion, AI transparency (EU AI Act Art. 50) and WCAG 2.2 AA as target.
- Tests back the claims: `16-compliance-a11y` (register, axe-core), `23-ki-kennzeichnung-video` (provenance in video and iXML), `19-security`, `24-cloud-sync`.
- The document is a technical description, not legal advice. The responsible party must check it before productive use.
- Third-country transfers depend on the chosen region (Firebase: `europe-west6` Zurich recommended). AI calls go through the user's own proxy; the processing contract is the operator's task.
- AI output carries a marking (provenance in metadata, visible label where applicable).

## Gotchas

- Do not state that a system is "compliant". Write what is implemented, what is tested and what is open.
- A skill that stores data must add it to the data register and to the deletion path.
- Keep personal data, tokens and addresses out of logs, fixtures and skills.
