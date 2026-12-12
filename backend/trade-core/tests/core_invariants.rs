use rust_decimal_macros::dec;
use traide_core::domain::{
    calculate_required_margin, calculate_unrealized_pnl, JournalEntry, JournalLine, OrderStatus,
    OrderType, Side,
};
use traide_core::engines::TradeCoreState;

#[test]
fn test_order_state_machine_legal_and_illegal_transitions() {
    let s = OrderStatus::New;
    let s = s.transition(OrderStatus::PendingValidation).unwrap();
    let s = s.transition(OrderStatus::Approved).unwrap();
    let s = s.transition(OrderStatus::Routing).unwrap();
    let s = s.transition(OrderStatus::SentToSimulator).unwrap();
    let s = s.transition(OrderStatus::Acknowledged).unwrap();
    let s = s.transition(OrderStatus::Filled).unwrap();
    assert_eq!(s, OrderStatus::Filled);

    // Illegal: cannot jump directly from New to Filled
    assert!(OrderStatus::New.transition(OrderStatus::Filled).is_err());
    // Illegal: cannot cancel an already Filled order
    assert!(OrderStatus::Filled.transition(OrderStatus::Cancelled).is_err());
}

#[test]
fn test_decimal_margin_and_pnl_calculations() {
    let margin = calculate_required_margin(dec!(0.10), dec!(100000), dec!(1.08465), 100);
    assert_eq!(margin, dec!(108.47));

    let pnl_buy = calculate_unrealized_pnl(
        Side::Buy,
        dec!(1.08400),
        dec!(1.08550),
        dec!(1.08565),
        dec!(0.10),
        dec!(100000),
    );
    assert_eq!(pnl_buy, dec!(15.00));
}

#[test]
fn test_double_entry_journal_must_balance() {
    let unbalanced = JournalEntry {
        id: "jrn_1".into(),
        tenant_id: "tenant_alpha".into(),
        idempotency_key: "k1".into(),
        source_event: "test".into(),
        currency: "USD".into(),
        lines: vec![
            JournalLine {
                ledger_account_id: "a1".into(),
                debit: dec!(100.00),
                credit: dec!(0),
                currency: "USD".into(),
            },
            JournalLine {
                ledger_account_id: "a2".into(),
                debit: dec!(0),
                credit: dec!(99.00),
                currency: "USD".into(),
            },
        ],
    };
    assert!(unbalanced.validate_balanced().is_err());
}

#[tokio::test]
async fn test_tenant_isolation_and_idempotency() {
    let core = TradeCoreState::new_demo();
    // Cross-tenant attempt must fail
    let res = core
        .submit_demo_order(
            "tenant_prime",
            "acct_alpha_demo_1",
            "inst_eurusd",
            Side::Buy,
            OrderType::Market,
            dec!(0.10),
            "idem_1",
        )
        .await;
    assert!(res.is_err());

    // Valid tenant order succeeds and is idempotent
    let o1 = core
        .submit_demo_order(
            "tenant_alpha",
            "acct_alpha_demo_1",
            "inst_eurusd",
            Side::Buy,
            OrderType::Market,
            dec!(0.10),
            "idem_2",
        )
        .await
        .unwrap();
    let o2 = core
        .submit_demo_order(
            "tenant_alpha",
            "acct_alpha_demo_1",
            "inst_eurusd",
            Side::Buy,
            OrderType::Market,
            dec!(0.10),
            "idem_2",
        )
        .await
        .unwrap();
    assert_eq!(o1.id, o2.id);
}
