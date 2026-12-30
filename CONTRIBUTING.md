# Contributing to Sakan

Thanks for helping build Arabic-first open source!

## Ground rules

- **Never commit real tenant/landlord data** — names, phone numbers, ID numbers,
  lease codes or cheque numbers. Demo data must stay clearly fictional.
- Sakan is a record-keeping tool, **not legal advice**. Contributions must not
  present generated summaries as legally binding contracts, and jurisdiction-specific
  rules should be configurable, never hard-coded as universal law.
- Arabic-first UI: new user-facing strings in Arabic (RTL), code and comments in English.
- Money is integer minor units everywhere. No floats for money.

## Development

```bash
npm install
npm run dev          # API :4000 + web :5173
npm run typecheck    # strict TypeScript, server + client
npm test             # domain unit + API integration tests
```

Domain rules belong in `server/src/domain.ts` (pure, unit-tested). API routes in
`server/src/app.ts` must scope every query by `owner_id`.

## Pull requests

Keep PRs focused, add tests for engine changes, and update README/README.ar when
behavior changes.
