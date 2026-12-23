PROJECT := PM.xcodeproj
SCHEME  := PM
export DEVICE_ID SIMULATOR_ID TEST_ENV
# TEST_ENV=1 on make build-mac, run, install-mac or install-simulator makes the test build, "PM Test", which starts on the local stack.
RUN_APP = $(if $(filter 1,$(TEST_ENV)),build/macos-test/Build/Products/Debug/PM Test.app,build/macos/Build/Products/Debug/PM.app)

.PHONY: help build-mac build-ios test test-contracts test-ios run install-mac update-mac install-iphone send-iphone send-iphone-stop install-simulator dev simulators devices beta beta-ios check

help:
	@printf '%s\n' \
		'make build-mac           Build Debug for macOS without installing (signed with your team, so macOS keeps its permissions)' \
		'make build-ios           Build Debug for the iOS Simulator without installing' \
		'make test                Run the unit tests on the Mac (PM_LIVE_API=1 also reads the local stack)' \
		'make test-contracts      Run only the check that the models decode the API's answers in contracts/ (the fast one)' \
		'make test-ios            Run the unit tests in the configured simulator (SIMULATOR_ID)' \
		'make run                 Build Debug for the Mac and open it' \
		'make install-mac         Build Release, install it into /Applications (DESTINATION_DIR=... to change, OPEN=0 not to open it); skipped if that version is already installed (FORCE=1 installs anyway)' \
		'make install-simulator   Build, install and launch in the iOS Simulator (SIMULATOR_ID from `make simulators`)' \
		'make dev                 Watch edits, rebuild and relaunch in the configured simulator' \
		'make install-iphone      Build, install and launch on every configured iPhone or iPad (DEVICE_ID, comma-separated)' \
		'make send-iphone         Build the iPhone app and serve it on your tailnet: open the printed address on the iPhone and tap Install (no cable, no TestFlight)' \
		'make send-iphone-stop    Stop serving that build' \
		'TEST_ENV=1               With build-mac, run, install-mac or install-simulator: the test build "PM Test" (its own app, on the local stack at 127.0.0.1:9101, never the live server)' \
		'make simulators          List available simulators and their identifiers' \
		'make devices             List connected devices and their identifiers' \
		'make beta                Archive the iPhone and iPad build and upload it to TestFlight (needs apple/.env.beta)' \
		'make check               Check script syntax'

build-mac:
	./scripts/build_mac.sh

build-ios:
	xcodebuild -project $(PROJECT) -scheme $(SCHEME) -configuration Debug \
		-destination 'generic/platform=iOS Simulator' -derivedDataPath build/ios-simulator CODE_SIGNING_ALLOWED=NO build

test:
	TEST_RUNNER_PM_LIVE_API=$(PM_LIVE_API) xcodebuild test -project $(PROJECT) -scheme $(SCHEME) -configuration Debug \
		-destination 'platform=macOS' -derivedDataPath build/macos CODE_SIGNING_ALLOWED=NO

test-contracts:
	xcodebuild test -project $(PROJECT) -scheme $(SCHEME) -configuration Debug \
		-destination 'platform=macOS' -derivedDataPath build/macos CODE_SIGNING_ALLOWED=NO -only-testing:PMTests/ContractTests

test-ios:
	bash ./scripts/test_simulator.sh

run: build-mac
	./scripts/quit_mac.sh
	open "$(RUN_APP)"

install-mac:
	./scripts/install_mac.sh

# What sdc-update runs for "Update available": the app, then the pm command, and pm agent restarted into it.
update-mac: install-mac
	@echo '@sdc:step 0.92 Updating the pm command…'
	cargo install --path ../cli --locked --force --quiet
	launchctl kickstart -k gui/$$(id -u)/com.seferdesign.pm-agent 2>/dev/null || true

install-simulator:
	bash ./scripts/install_simulator.sh

dev:
	python3 ./scripts/dev_simulator.py

install-iphone:
	./scripts/install_iphone.sh

send-iphone:
	bash ./scripts/ota.sh publish

send-iphone-stop:
	bash ./scripts/ota.sh stop

simulators:
	xcrun simctl list devices available

devices:
	xcrun devicectl list devices

beta: beta-ios

beta-ios:
	bash ./scripts/beta.sh ios

check:
	bash -n scripts/install_mac.sh
	bash -n scripts/build_mac.sh
	bash -n scripts/local_signing.sh
	bash -n scripts/install_simulator.sh
	bash -n scripts/install_iphone.sh
	bash -n scripts/load_env.sh
	bash -n scripts/quiet.sh
	bash -n scripts/test_env.sh
	bash -n scripts/quit_mac.sh
	bash -n scripts/beta.sh
	bash -n scripts/ota.sh
	bash -n scripts/version.sh
	bash -n scripts/test_simulator.sh
	python3 -m py_compile scripts/dev_simulator.py
