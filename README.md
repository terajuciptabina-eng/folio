# Folio by GomoGie

AI-powered digital portfolio generator.

## Product promise

**Upload one CV. Get a professional digital portfolio automatically.**

A user uploads a CV (PDF or DOCX). Folio extracts supported information, generates structured portfolio content, selects a suitable premium template, renders a responsive portfolio, and publishes it at:

`https://folio.hellogomogie.com/{username}`

## Core user experience

1. Upload CV.
2. Extract profile, career history, education, skills, projects, credentials, and contact details.
3. Generate polished portfolio copy grounded in the uploaded CV.
4. Select the most suitable premium template automatically.
5. Render desktop and mobile layouts.
6. Publish and assign a unique username URL.
7. Allow the user to edit or replace the CV later.

The default path should require no manual form-filling or template selection. Editing remains optional.

## Initial template families

- **Executive** — leadership, management, corporate professionals.
- **Creative** — designers, architects, artists, and visual practitioners.
- **Developer** — software, technology, and engineering profiles.
- **Professional** — consultants, freelancers, and specialists.

Templates share one content schema and rendering contract so users can switch designs without re-uploading their CV.

## Product principles

- CV is the source of truth. Do not invent roles, dates, credentials, project values, achievements, or outcomes.
- Keep the original CV private. Never expose it on the public portfolio.
- Do not render empty sections.
- Preserve source wording and flag internally any ambiguous or conflicting extracted facts for controlled handling.
- Public portfolios are responsive, accessible, fast, and SEO-friendly.
- Keep the upload-to-publish journey simple and automatic.

## Proposed architecture

- Frontend: React + TypeScript.
- Edge/API: Cloudflare Workers.
- Database: Cloudflare D1.
- File and image storage: Cloudflare R2.
- Portfolio URLs: path-based routing at `folio.hellogomogie.com/{username}`.
- AI extraction and writing: provider-agnostic structured-output interface; provider keys remain server-side.

## Initial delivery milestones

1. Foundation and design system.
2. CV upload and text extraction for PDF/DOCX.
3. Structured CV parser and validation.
4. Shared portfolio content schema.
5. Four premium responsive templates.
6. Automatic template selection and rendering.
7. Publishing, username routing, and SEO metadata.
8. End-to-end test using the supplied Executive CV 2026.

## Repository conventions

- `main` is the source of truth.
- Keep implementation changes focused and tested.
- Fix root causes rather than layering patches.
- Never commit uploaded CVs, secrets, API keys, or private user data.
