# Baseline backend test results

- Recorded: 2026-12-08T08:41Z
- Commit: 8a44745 (tag baseline-vanilla-frontend), branch feature/react-frontend-migration
- Python: Python 3.12.3
- Command: `python -m unittest -v test_medsupply`

```
test_i01_recommendation_flow_and_cache ... ok
test_i02_evaluation ... ok
test_i03_page_loads_script_without_inline_js ... ok
test_i04_worked_example_from_problem_statement ... ok
test_i05_ai_recommendations_are_grounded ... ok
test_i06_report_export ... ok
test_s01_unauthenticated ... ok
test_s02_cross_facility ... ok
test_s03_researcher_read_only ... ok
test_s04_invalid_quantities ... ok
test_s05_sql_injection ... ok
test_s06_secrets_not_exposed ... ok
test_s07_invalid_ai_transfer ... ok
test_s08_transfer_needs_authorised_human ... ok
test_s09_audit_immutable ... ok
test_s10_audit_has_no_credentials ... ok
test_s11_csrf_header_and_headers ... ok
test_s12_generic_errors ... ok
test_s13_public_session_is_read_only ... ok
test_s14_static_path_traversal ... ok
test_s15_signup_creates_read_only_account ... ok
test_s16_forecast_and_map_scoping ... ok
test_s99_rate_limit ... ok
test_boundary_cover_equals_window ... ok
test_expired_item_flagged ... ok
test_expiry_waste ... ok
test_pending_transfer_reduces_order ... ok
test_redistribution_and_procurement_math ... ok
test_short_shelf_life_blocks_transfer ... ok
test_source_keeps_safety_and_target ... ok
test_stockout_flagged_and_not_flagged ... ok
test_surplus_not_double_allocated ... ok
test_transit_slower_than_supplier_blocks_transfer ... ok
test_zero_rate_never_stockout ... ok

----------------------------------------------------------------------
Ran 34 tests in 1.076s

OK
```
