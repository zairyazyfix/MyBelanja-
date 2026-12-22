# MyBelanja

Offline-first personal finance PWA by GOBROKE STUDIO.

## Features

- Income, expense and transfer transactions
- IndexedDB local storage with preserved MyExpenses transaction compatibility
- Accounts, quick templates, budgets and monthly reports
- Salary/payday schedules and salary deduction records
- Fixed debts, recurring expenses, savings goals
- Subscriptions and BNPL instalments
- Financial calendar, Safe-to-Spend and net worth
- Local receipt storage and manual receipt-detail entry
- Date-grouped transaction history with details, swipe shortcuts and an 8-second undo window for deletes
- Localized RM currency and day/month/year dates
- Accessible loading skeletons and reusable empty states
- Optional haptic feedback on supported devices
- English and Bahasa Melayu
- JSON backup and validated restore with a pre-restore safety backup
- PWA app-shell caching and reduced-motion support

## Development

Serve the folder through a local HTTP server:

```bash
python3 -m http.server 4173
```

Open `http://localhost:4173/`. PWA installation and service workers require HTTPS or localhost.

## Database compatibility

- Existing IndexedDB database: `myexpenses-local-v1`
- Existing transaction object store: `transactions`
- Versioned upgrade: database version 2 adds the `collections` object store
- Existing transaction records and IDs remain unchanged
- Existing `myexpenses-budget` localStorage value remains supported
- Backups use the `MyBelanja` app name and remain compatible with the earlier `MyExpenses` backup shape
