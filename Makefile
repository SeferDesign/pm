# Installs every client of pm on this Mac in one go: the Mac app, the iPhone app, then the CLI and its background agent.
# It replaces /Applications/PM.app and the app on your phone, so run it on purpose. The phone needs DEVICE_ID in apple/.env.
.PHONY: install

install:
	npm run mac:install
	npm run ios:install
	npm run cli:install
	pm agent install
