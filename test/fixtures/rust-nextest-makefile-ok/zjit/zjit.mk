ZJIT_NEXTEST_ENV := INSTA_WORKSPACE_ROOT=$(CURDIR)

.PHONY: zjit-check zjit-test
zjit-check:
	$(MAKE) zjit-test
	$(MAKE) test-all TESTS='test_zjit_cli.rb'

zjit-test:
	$(ZJIT_NEXTEST_ENV) $(CARGO) nextest run --manifest-path crates/api/Cargo.toml
