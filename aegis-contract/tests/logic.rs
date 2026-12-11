use aegis_screen::logic::*;

const CUSTOMER: &[u8] = include_bytes!("../examples/customer.json");
const SCREEN: &[u8] = include_bytes!("../examples/screen-input.json");
const USER: &[u8] = &[0x11; 20];

/// Midnight UTC on a civil date, as cluster seconds.
fn at(y: i64, m: u32, d: u32) -> u64 {
    let days = days_from_civil((y, m, d));
    (days * 86_400) as u64
}

fn customer() -> CustomerRecord {
    parse_record(CUSTOMER).expect("example record is valid")
}

fn ask(json: &str) -> ScreenInput {
    parse_screen_input(json.as_bytes()).expect("valid screen input")
}

fn rules_of(json: &str) -> Rules {
    let input = ask(json);
    input.rules
}

#[test]
fn example_screen_all_pass_for_example_tenant() {
    let input = parse_screen_input(SCREEN).unwrap();
    let answers = evaluate(&customer(), &input.rules, input.lease.as_ref(), at(2026, 11, 17)).unwrap();
    assert_eq!(answers.len(), 8);
    assert!(answers.values().all(|ok| *ok), "{answers:?}");
}

#[test]
fn answers_never_contain_a_value() {
    let input = parse_screen_input(SCREEN).unwrap();
    let answers = evaluate(&customer(), &input.rules, input.lease.as_ref(), at(2026, 11, 17)).unwrap();
    let out = serde_json::to_string(&answers).unwrap();
    for value in ["Alex", "1990", "GB82", "385000", "London", "alex@example.com", "Example Ltd", "120000"] {
        assert!(!out.contains(value), "{value} leaked into {out}");
    }
}

#[test]
fn age_turns_on_the_birthday() {
    let rules = rules_of(r#"{"rules":{"min_age":36}}"#);
    assert!(!evaluate(&customer(), &rules, None, at(2026, 4, 11)).unwrap()["min_age"]);
    assert!(evaluate(&customer(), &rules, None, at(2026, 4, 12)).unwrap()["min_age"]);
}

#[test]
fn expired_id_fails() {
    let rules = rules_of(r#"{"rules":{"id_not_expired":true}}"#);
    assert!(evaluate(&customer(), &rules, None, at(2031, 4, 11)).unwrap()["id_not_expired"]);
    assert!(!evaluate(&customer(), &rules, None, at(2031, 4, 12)).unwrap()["id_not_expired"]);
}

#[test]
fn affordability_defaults_to_three_x_rent() {
    // Example tenant earns 385000; rent 120000 x 3 = 360000 passes.
    let input = ask(r#"{"rules":{"employed":true},"lease":{"monthly_rent_cents":120000,"lease_end_on":"2027-12-01"}}"#);
    let answers = evaluate(&customer(), &input.rules, input.lease.as_ref(), at(2026, 11, 17)).unwrap();
    assert!(answers["affordability"]);

    // Rent 130000 x 3 = 390000 > 385000 fails.
    let input = ask(r#"{"rules":{"employed":true},"lease":{"monthly_rent_cents":130000,"lease_end_on":"2027-12-01"}}"#);
    let answers = evaluate(&customer(), &input.rules, input.lease.as_ref(), at(2026, 11, 17)).unwrap();
    assert!(!answers["affordability"]);
}

#[test]
fn custom_income_ratio_applies() {
    // ratio 2: rent 190000 x 2 = 380000 passes.
    let input = ask(
        r#"{"rules":{"employed":true},"lease":{"monthly_rent_cents":190000,"lease_end_on":"2027-12-01","income_ratio":2}}"#,
    );
    let answers = evaluate(&customer(), &input.rules, input.lease.as_ref(), at(2026, 11, 17)).unwrap();
    assert!(answers["affordability"]);
}

#[test]
fn id_must_cover_the_whole_lease() {
    // Example ID expires 2031-04-11: a lease ending before that passes,
    // a lease ending after it fails even though the ID is valid today.
    let input = ask(r#"{"rules":{"id_not_expired":true},"lease":{"monthly_rent_cents":100000,"lease_end_on":"2031-04-11"}}"#);
    let answers = evaluate(&customer(), &input.rules, input.lease.as_ref(), at(2026, 11, 17)).unwrap();
    assert!(answers["id_valid_through_lease"]);

    let input = ask(r#"{"rules":{"id_not_expired":true},"lease":{"monthly_rent_cents":100000,"lease_end_on":"2031-04-12"}}"#);
    let answers = evaluate(&customer(), &input.rules, input.lease.as_ref(), at(2026, 11, 17)).unwrap();
    assert!(!answers["id_valid_through_lease"]);
}

#[test]
fn kyc_recency_boundary() {
    // KYC verified 2025-01-20. 90 days before 2026-03-01 is ~2025-12-01.
    let input = ask(
        r#"{"rules":{"kyc_verified":true},"lease":{"monthly_rent_cents":100000,"lease_end_on":"2027-12-01","kyc_max_age_days":30}}"#,
    );
    let answers = evaluate(&customer(), &input.rules, input.lease.as_ref(), at(2026, 3, 1)).unwrap();
    assert!(!answers["kyc_recent"], "a year-old KYC must fail a 30-day window");
}

#[test]
fn kyc_recent_passes_within_window() {
    let input = ask(
        r#"{"rules":{"kyc_verified":true},"lease":{"monthly_rent_cents":100000,"lease_end_on":"2027-12-01","kyc_max_age_days":800}}"#,
    );
    let answers = evaluate(&customer(), &input.rules, input.lease.as_ref(), at(2026, 3, 1)).unwrap();
    assert!(answers["kyc_recent"]);
}

#[test]
fn lease_in_the_past_is_rejected() {
    let input = ask(r#"{"rules":{"employed":true},"lease":{"monthly_rent_cents":100000,"lease_end_on":"2020-01-01"}}"#);
    assert!(evaluate(&customer(), &input.rules, input.lease.as_ref(), at(2026, 11, 17)).is_err());
}

#[test]
fn residency_and_kyc() {
    let mut record = customer();
    record.kyc.status = KycStatus::Pending;
    let rules = rules_of(r#"{"rules":{"residency_in":["FR"],"kyc_verified":true}}"#);
    let answers = evaluate(&record, &rules, None, at(2026, 11, 17)).unwrap();
    assert!(!answers["residency_in"]);
    assert!(!answers["kyc_verified"]);
}

#[test]
fn agent_cannot_store_or_forget() {
    assert_eq!(self_only_key(Some(USER), true), Err(VaultError::DelegatedCallerNotAllowed));
    assert_eq!(self_only_key(None, false), Err(VaultError::NoCallingUser));
    assert_eq!(self_only_key(Some(USER), false), Ok(record_key(USER)));
}

#[test]
fn screen_reads_only_the_calling_tenant() {
    assert_eq!(subject_key(Some(USER)), Ok(b"1111111111111111111111111111111111111111".to_vec()));
    assert_eq!(subject_key(None), Err(VaultError::NoCallingUser));
}

#[test]
fn record_validation() {
    let mut v: serde_json::Value = serde_json::from_slice(CUSTOMER).unwrap();
    v["date_of_birth"] = "12/04/1990".into();
    let err = parse_record(&serde_json::to_vec(&v).unwrap()).unwrap_err();
    assert!(err.to_string().contains("date_of_birth"), "{err}");
    assert!(!err.to_string().contains("12/04/1990"), "error must not echo the value");

    let mut v: serde_json::Value = serde_json::from_slice(CUSTOMER).unwrap();
    v["ssn"] = "123".into();
    assert!(parse_record(&serde_json::to_vec(&v).unwrap()).is_err(), "unknown fields are rejected");
}

#[test]
fn screen_input_validation() {
    assert!(parse_screen_input(br#"{"rules":{}}"#).is_err(), "no rule asked");
    assert!(parse_screen_input(br#"{"rules":{"kyc_verified":false}}"#).is_err());
    assert!(parse_screen_input(br#"{"rules":{"residency_in":[]}}"#).is_err());
    assert!(parse_screen_input(br#"{"rules":{"credit_score":700}}"#).is_err());
    assert!(parse_screen_input(
        br#"{"rules":{"employed":true},"lease":{"monthly_rent_cents":0,"lease_end_on":"2027-01-01"}}"#
    )
    .is_err());
    assert!(parse_screen_input(
        br#"{"rules":{"employed":true},"lease":{"monthly_rent_cents":100000,"lease_end_on":"2027-13-01"}}"#
    )
    .is_err());
    assert!(parse_screen_input(
        br#"{"rules":{"employed":true},"lease":{"monthly_rent_cents":100000,"lease_end_on":"2027-01-01","income_ratio":0}}"#
    )
    .is_err());
}
