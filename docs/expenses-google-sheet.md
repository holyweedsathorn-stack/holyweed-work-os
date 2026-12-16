# Expense log ↔ Google Sheet

Staff log expenses on the staff screen (**Stock** tab → **Expenses**), with a receipt photo, and share the receipt to the LINE group. Every 5 minutes, each branch's Google Sheet syncs with the Work OS through a small Apps Script:

- **Expenses logged in the app** are added to the sheet's **Expenses log** tab.
- **Rows typed into that tab** are added to the app.
- **Edits made in the sheet** (date, category, amount, description) update the app. The sheet is where you correct mistakes.
- **Rows deleted from the sheet** are deleted from the app.
- **Daily totals per category** feed the dashboard and monthly report.

Receipt photos are deleted from the app after 2 months. The expense rows stay.

## Columns on "Expenses log"

| Date | Category | Amount | Description | Logged by | Source | ID (hidden) |
|---|---|---|---|---|---|---|

- **Category:** Operating, Cost of goods, Salary advance, or Other.
- **ID:** filled in automatically. Don't edit it or copy it to another row.

## One-time setup

1. **Make a secret.** Use any long random password, for example from a password manager. Don't send it in chat.
2. **Vercel:** open Project → Settings → Environment Variables, add `EXPENSE_SHEET_SECRET` with that value (Production), then redeploy.
3. **For each branch's Google Sheet:**
   1. Open Extensions → Apps Script and paste in `scripts/expenses-sheet-sync.gs`.
   2. Set `APP_URL` to your live app address followed by `/api/sheets/expenses`.
   3. Set `BRANCH` to `sathorn` or `sukhumvit`.
   4. Open Project Settings (gear icon) → Script Properties → add `EXPENSE_SHEET_SECRET` with the same value as in Vercel.
   5. Pick `setup` in the function menu and press **Run**, then allow access when Google asks. This creates the **Expenses log** tab and the 5-minute timer.
4. **Check it works:** log a test expense on the staff screen. It should appear on the sheet within 5 minutes.

The old monthly tabs aren't touched. Uploading them on the Import page still works for past months.
