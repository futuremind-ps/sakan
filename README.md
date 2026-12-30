# 🏠 Sakan — سكن

**The Arabic-first rental property manager. Leases, rent and maintenance without the chaos.**

[![CI](https://github.com/futuremind-ps/sakan/actions/workflows/ci.yml/badge.svg)](https://github.com/futuremind-ps/sakan/actions/workflows/ci.yml)
![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue.svg)
![Tests](https://img.shields.io/badge/tests-41%20passing-brightgreen.svg)

Small landlords and agencies across the Arab world manage units, annual leases paid in
cheques, arrears and maintenance in notebooks and WhatsApp threads. Sakan brings it
into one calm Arabic-first system: properties and units, tenants, leases with
installment/cheque schedules, rent collection with QR receipts, expiry and renewal
alerts, maintenance tickets with SLA priorities, and a tenant portal where each
tenant sees only their own schedule and balance.

> ⚖️ **Disclaimer:** Sakan is a record-keeping and management tool, **not legal
> advice**. Lease forms, cheque law, late-fee rules and tenant protections differ by
> country and city — always use a locally valid contract and consult a qualified
> professional for legal matters.

## ✨ Features

- 🏢 **Properties & units** — buildings, floors, rooms/baths/area, asking rent,
  vacant / occupied / maintenance status, per-property occupancy and yield.
- 👤 **Tenants** — Arabic-aware search, phone normalization, masked ID (last 4 only).
- 📄 **Leases** — create from unit + tenant with overlap protection, annual rent,
  deposit, escalation %, documents checklist (ID copy, contract, keys, cheques,
  deposit receipt), printable Arabic lease summary.
- 🧾 **Installments & cheques** — monthly / quarterly / semiannual / annual schedules
  or a custom cheque count spread across the year; month-end date clamping; exact
  minor-unit splitting; cheque lifecycle pending → deposited → cleared / bounced →
  replaced (a bounced cheque stops counting as collected); QR receipts.
- ⏰ **Arrears & expiry** — overdue tracking with aging buckets (1–30 … 90+ days),
  optional late fee (flat or %, capped, with grace days — can be fully disabled),
  expiry alerts at 90/60/30 days, one-click renewal with escalation.
- 🔐 **Termination & deposit settlement** — deductions + unpaid dues netted against
  the deposit, refund or tenant-owed amount computed, unit freed.
- 🔧 **Maintenance** — owner- or tenant-reported tickets, priority SLA due dates
  (urgent 1d … low 14d), breach flags, cost tracking that posts to expenses.
- 👨‍👩‍👧 **Tenant portal** — `/tenant/:slug` + phone + lease code → own schedule,
  balance and maintenance submission only; generic errors, rate-limited.
- 📊 **Dashboard & reports** — occupancy, due vs collected this month, arrears,
  expiring leases, bounced cheques, net yield after expenses; rent-roll CSV
  (UTF-8 BOM for Excel), notifications log, audit log.
- 📱 **PWA**, Arabic-first RTL, self-hosted SQLite, per-owner data isolation.

## 🧮 The engine

Pure, dependency-free domain logic in `server/src/domain.ts`, unit-tested:

| Area | Rules |
|---|---|
| Schedule | frequency → due dates with month-end clamp (Jan 31 → Feb 28 → Mar 31); remainder minor units go to earliest installments |
| Proration | mid-month move-in/out by actual days in month; annual actual/365 |
| Status | paid / partial / due / overdue with configurable grace days |
| Late fee | none / flat / percent of outstanding, optional cap, grace-aware |
| Aging | current, 1–30, 31–60, 61–90, 90+ day buckets |
| Renewal | escalation % → new annual rent, increase, monthly equivalent |
| Deposit | deposit − deductions − unpaid dues = refund (or amount owed) |
| Cheques | strict state machine; bounced/replaced never count as collected |
| SLA | urgent 1d, high 3d, normal 7d, low 14d; breach detection |

Money is always integer minor units. Payments allocate oldest-installment-first.

## 🚀 Quick start

```bash
npm install
npm run dev        # API :4000, web http://localhost:5173
```

Demo (fictional data, seeded on empty DB): `demo@sakan.app` / `demo1234` —
3 properties, 10 units, 8 tenants, leases incl. one expiring soon, arrears with a
bounced cheque, and open maintenance. Tenant portal demo: `#/tenant/sakan`,
phone `0599100001`, lease code `SK-DEMO01`.

Production:

```bash
npm run build
JWT_SECRET="a-long-random-secret" DATABASE_PATH=data/sakan.db npm start
# or: docker compose up --build
```

Set `SEED_DEMO=0` to start with an empty database.

## 🔌 API (summary)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register` · `/api/auth/login` | Owner account (scrypt + HS256 token) |
| GET | `/api/dashboard` | Occupancy, collections, arrears, expiring, maintenance |
| CRUD | `/api/properties` · `/api/units` · `/api/tenants` | Portfolio management |
| GET/POST | `/api/leases`, GET `/api/leases/:id` | Leases with computed schedule/balance |
| POST | `/api/leases/:id/payments` | Record cash/transfer/cheque payment |
| PATCH | `/api/payments/:id/cheque` | Cheque status transition |
| GET | `/api/payments/:id/receipt` | Receipt + QR data URL |
| POST | `/api/leases/:id/renew` · `/terminate` | Renewal / termination + deposit settlement |
| PUT | `/api/leases/:id/documents` | Documents checklist |
| CRUD | `/api/maintenance`, `/api/expenses` | Tickets (SLA) and property expenses |
| GET | `/api/reports/rent-roll.csv` | Rent roll export (BOM) |
| POST | `/api/public/tenant/:slug` (+`/maintenance`) | Tenant portal (phone + lease code) |
| GET | `/api/notifications` · `/api/audit` | Logs |

## 🧪 Tests

```bash
npm run typecheck   # strict, server + client
npm test            # 41 tests: 24 domain unit + 17 API integration
```

## 🗺️ Roadmap

- Staff/agent roles and multi-owner agencies
- WhatsApp/SMS reminders (channel abstraction exists; log channel implemented)
- Document file uploads (currently a checklist)
- Utility meter readings and service-charge splitting
- Multi-year leases and rent-index escalation

## ⚠️ Limitations (v0.1)

- One owner portfolio per account; no staff roles yet.
- Notifications are logged, not sent; WhatsApp/SMS are pluggable but not wired.
- Tenant portal relies on phone + lease code (treat the code as semi-private).
- Auth token in `localStorage` — serve over HTTPS in production.
- Demo data is fictional and labeled as such.

## 📄 License

MIT © FutureMind Technologies — open source from Palestine 🇵🇸
