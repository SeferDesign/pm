# Installs every client of pm on this Mac in one go: the Mac app, the iPhone app, then the CLI and its background agent.
# It replaces /Applications/PM.app and the app on your phone, so run it on purpose. The phone needs DEVICE_ID in apple/.env.
# The Mac app, the iPhone app and the CLI build side by side (they share nothing), and the agent restarts once the CLI is in.
# Each one runs to the end even if another fails, and make fails if any did.
.PHONY: install

install:
	@fail=0; \
	npm run --silent mac:install & mac=$$!; \
	npm run --silent ios:install & ios=$$!; \
	( npm run --silent cli:install && pm agent install ) & cli=$$!; \
	wait $$mac || fail=1; wait $$ios || fail=1; wait $$cli || fail=1; \
	exit $$fail
