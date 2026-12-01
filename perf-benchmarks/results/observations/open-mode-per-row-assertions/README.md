# Observation: per-row assertions on a 500-row table in `cypress open`

These are dress-rehearsal records, kept because the report cites them. They are not
part of any measured batch.

The first version of `admin/orders-table.cy.ts` checked each of the 500 rows with an
`expect()` inside `.each()` (about 1,500 assertions across the spec), and
`admin/orders-export.cy.ts` checked each CSV row with two `expect()`s inside `forEach`
(about 1,000). In `cypress open`, every one of those assertions is logged with a DOM
snapshot of a page that holds the 500-row table.

What the records show, on Chrome for Testing 157 in this container:

- `pilot-hardening-1-open-run.runs.jsonl.gz`: a full open-mode run of the suite
  timed out on Cypress 13.17.0, 14.5.4, 15.21.2 and 16.5.0, each with one spec not
  finishing within 600 s. That version of the harness did not record which spec.
  Playwright 1.65.1 UI mode ran the same suite to completion (all tests passed).
- `pilot-diag-open.runs.jsonl.gz`: a diagnostic open-mode run on 16.5.0 with a 180 s
  per-spec limit. `admin/orders-export.cy.ts` finished in 71.8 s and
  `admin/orders-table.cy.ts` did not finish within 180 s; the other admin and account
  specs took 2–5 s each.
- In `cypress run` (no snapshots), the same two specs took 8.7–12.6 s and 4.0–4.2 s.

The suite now writes these checks as one assertion over the whole collection (the
violations list must be empty), in both the Cypress and Playwright twins.
