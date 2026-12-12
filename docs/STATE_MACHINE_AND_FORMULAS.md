# Order State Machine, Risk/Margin Formulas & Ledger Invariants

## 1. Authoritative Order State Machine
Legal transitions are strictly enforced; invalid transitions are rejected with `INVALID_STATE_TRANSITION`:

```text
NEW
  -> PENDING_VALIDATION
       -> REJECTED
       -> APPROVED
            -> ROUTING
                 -> SENT_TO_SIMULATOR | SENT_TO_LP
                      -> ACKNOWLEDGED
                           -> PARTIALLY_FILLED
                                -> FILLED
                                -> CANCEL_PENDING -> CANCELLED
                           -> FILLED
                           -> REJECTED
                           -> CANCEL_PENDING -> CANCELLED
                           -> EXPIRED
                      -> REJECTED
            -> CANCEL_PENDING -> CANCELLED
```

## 2. Decimal-Safe Financial Formulas
All calculations use fixed-point decimal arithmetic (`rust_decimal::Decimal` in Rust, `decimal.js` in TypeScript). Binary floating point (`f64` / `number`) is prohibited for money, prices, margins, and P&L.

- **Required Initial Margin**:
  `required_margin = (volume * contract_size * reference_price) / account_leverage`
  (or `volume * contract_size * reference_price * instrument.margin_rate` when instrument-level margin overrides leverage).
- **Unrealized P&L (Long / BUY)**:
  `unrealized_pnl = (current_bid - open_price) * volume * contract_size`
- **Unrealized P&L (Short / SELL)**:
  `unrealized_pnl = (open_price - current_ask) * volume * contract_size`
- **Account Equity**:
  `equity = balance + sum(unrealized_pnl) + sum(swap_accrued)`
- **Free Margin**:
  `free_margin = equity - used_margin`
- **Margin Level (%)**:
  `margin_level = (equity / used_margin) * 100` (when `used_margin > 0`)

## 3. Double-Entry Ledger Invariants
1. Every `journal_entry` MUST balance: `SUM(debit) == SUM(credit)` per currency.
2. Journal entries are **immutable** after posting. Corrections are posted as reversing/compensating entries.
3. Account `balance` is always derived from posted `journal_lines`, never updated as an isolated mutable number.
