# Swipe customer sales

## Daily invoice summaries (default)

The Vercel job at `/api/cron/swipe-daily` is scheduled for 18:25 UTC (11:55 PM India). Configure `CRON_SECRET`, `MONGODB_URI` and `SWIPE_API_TOKEN` on the server. Keep `SWIPE_SYNC_ENABLED` off. A local scheduler can use `node --env-file=.env.local scripts/swipe-daily.mjs` at the same time. The database accepts one attempt per India evening across both schedulers. A delayed morning run belongs to the previous evening.

The first scan starts after the last verified historical import, or yesterday if none exists. Subsequent scans include the previous successful date through the requested evening. Older backdated changes and deletions can be missed. A failed scan leaves the previous coverage intact for the next scheduled attempt. Only complete pages are published, keyed by invoice hash. The Sales vs Procurement dashboard reconciles them with app orders. Order History shows the sync status. No detailed orders, stock adjustments, payments or outbound invoices are created by this job.

The estimate in Order History and Sales vs Procurement uses the monthly `settings` record `swipeCalls:YYYY-MM`. Each list page reserves one call before sending, including failures. A new India calendar month starts a fresh allowance. The daily job stops at 90 of 100 calls. Activity outside the job is only included when recorded separately. The provider may enforce a lower remaining allowance.

The admin Customer Order History page uses the same saved invoices and duplicate checks as Sales vs Procurement. Its selected-period amounts include GST. Switch to Magizh records only for original app entries and itemized PDFs. Summary-only records cannot be edited or billed from this screen. Customer ledgers and stock are unchanged.

## Optional full two-way sync

The following instructions apply only when `SWIPE_SYNC_MODE=full` and `SWIPE_SYNC_ENABLED=true`. This replaces the daily job and makes additional unmetered per-order calls. Leave this mode off for the 100-call plan.

## Setup

Use an isolated test company and a separate app database for the first test. Do not point a preview deployment at the live database. Reserve the MD serial prefix for this app in Swipe. Check the company, customer IDs and product mappings before live use. Swipe can create customers and products for unknown partner IDs.

In [Swipe API Integration](https://app.getswipe.in/user?tab=api_integration), generate a company API key. Store it in the deployment's server environment. Keep secrets out of source control, logs and browser code.

| Variable | Purpose |
| --- | --- |
| SWIPE_API_TOKEN | Company API key without the Bearer prefix |
| SWIPE_WEBHOOK_SECRET | Optional shared secret for signed document events. Omit for polling alone |
| SWIPE_SYNC_ENABLED | Set to true only when ready to send and import new orders |
| SWIPE_EDITS_ENABLED | Optional. Enable only after testing edits in an isolated company |
| SWIPE_OUTBOUND_TYPE | invoice by default, or sales_order for new app orders |
| SWIPE_DEDUCT_STOCK | false by default. Set true to deduct inventory on incoming invoices only |

## Invoice polling without webhooks

After deployment with sync enabled, open Order History as an admin and click **Sync invoices now** before making new sales. Wait until the first scan finishes. That scan records existing invoice IDs for yesterday and today in India without importing them. Sales saved during initialization can also be skipped. Subsequent scans revisit the prior day and catch up from the last successful date in windows of up to seven days. Older backdated invoices can be missed. A run processes at most three list pages and a time-limited batch of pending jobs. Run again if a backlog remains.

The visible admin Order History page checks every two minutes. Configure CRON_SECRET for the existing daily Vercel fallback. There is no continuous two-minute polling when the page is closed. App orders trigger their own background export after saving. The polling endpoint only lists invoices.

The importer treats Premium Paneer (wholesale) as Premium Paneer, Butter (Unsalted) as Butter, and Soft Paneer Bulk and Magizh Soft (wholesale) as Soft Paneer. Verify these labels and the assumed local units for blank unit fields before activation.

## Linked edits

With both switches enabled, the worker checks up to three linked documents per poll and handles signed update notifications. It compares the current quantities, prices, GST and dates with the last matching version. Older links without a baseline require review if the copies differ. Imported orders stay read-only in the app. App-origin orders can send changes to the existing Swipe document. The worker checks the result before marking the edit done. It records applied changes in swipe_edit_history.

Paid documents, ambiguous customer links and unsupported outbound changes such as adding a product need review. Open Order History and expand Swipe to compare conflicting versions. The worker rechecks the chosen versions before applying the decision. The remote read and write are separate API calls, so avoid simultaneous changes during an export. Test with an unpaid invoice in a separate company before enabling live edits.

## Optional webhook

Once Swipe enables webhooks, register https://magizhdairy.vercel.app/api/swipe/webhook for document events with the identical signing secret. The handler returns 503 while disabled. The [Swipe webhook guide](https://developers.getswipe.in/webhooks) describes the signature and event fields.

## Acceptance checks

1. Create a test order with a known product and customer. Compare the date, GST, quantity, unit price and total with the single document created in Swipe. Verify the linked number on Order History and the single-order PDF. Downloading the PDF does not create another bill.
2. Create an invoice in Swipe and run another scan. If webhooks are available, test a separate sales order too. Verify that both generate Document Created events in this account. If the sales order event does not arrive, confirm support with Swipe. The list API rejected sales_order in the earlier read-only check.
3. Check that a duplicate delivery and the webhook for the app-created document do not change totals. Check the initial amount paid against the account ledger. The app logs it as Other. Subsequent payments are independent.
4. Review the Swipe panel in Order History as an admin. Refresh after processing. The queue runs after creation and on the existing subscription cron. The panel can also process pending jobs. Check Swipe before retrying an ambiguous bill. Never reset the serial counter or delete job history to retry.

## Matching and limitations

The app sends its customer ID unless a Swipe partner ID has been linked. Incoming parties are matched by partner ID, app ID, phone or GST. Conflicting matches and same-name customers without an identifier match require review. A new identifiable customer can be created with no price list. Products must match the local catalog by partner ID or name and use the app's units. Check aliases and package sizes before enabling sync. Orders use the existing app totals and its GST settings. Unsupported amounts, rates and stock failures are held for review.

An imported sales order affects customer totals just like an app order. Document IDs prevent replay. Different documents from conversions are not guaranteed to share a reference. Same-customer orders and invoices with matching totals and dates or references are flagged for review. Check conversions manually before using both workflows. Only enable one deployment per database and company.
