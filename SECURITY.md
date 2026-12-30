# Security Policy

## Reporting

Please report vulnerabilities privately via GitHub Security Advisories on
`futuremind-ps/sakan` rather than public issues.

## Deployment guidance

- Always set a long random `JWT_SECRET` and serve over HTTPS in production.
- Set `SEED_DEMO=0` for real deployments so no demo account exists.
- Back up the SQLite database file (`DATABASE_PATH`) regularly; it contains tenant
  personal data — encrypt backups and restrict access.
- Tenant portal access relies on phone number + lease code. Treat lease codes as
  semi-private, rotate them if leaked (terminate/recreate), and note the endpoint is
  rate-limited (30 requests/minute/IP).
- Only the last 4 digits of tenant ID numbers are stored. Keep it that way.
- Sakan is not legal advice; contract and cheque law vary by jurisdiction.

## Supported versions

Only the latest release receives security fixes.
