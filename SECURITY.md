# Security Policy

- Do not post secret values (tokens, keys, `.env` files, personal data) in issues or PRs.
  The published `.ehpk` is public — it must never contain API keys or credentials.
- The app has no backend server and no accounts. Location stays on the device; there is no
  location history to leak.
- Report vulnerabilities privately via GitHub Security Advisories at
  `https://github.com/Cheumbu/toilet-nav/security/advisories/new`.
  Please do not open a public issue for an active vulnerability.

Data accuracy issues (wrong toilet, wrong hours) are not security issues: use the
"Toilet data issue" GitHub template (or the 5-language feedback form linked in the issue chooser) instead.
