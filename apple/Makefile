PROJECT := PM.xcodeproj
SCHEME  := PM

.PHONY: help build-mac test install-mac run check

help:
	@printf '%s\n' \
		'make build-mac     Build Debug for macOS without installing' \
		'make test          Run the unit tests on the Mac (PM_LIVE_API=1 also reads the local stack)' \
		'make run           Build Debug and open it' \
		'make install-mac   Build Release, install it into /Applications (DESTINATION_DIR=... to change, OPEN=0 not to open it)' \
		'make check         Check script syntax'

build-mac:
	xcodebuild -project $(PROJECT) -scheme $(SCHEME) -configuration Debug \
		-destination 'platform=macOS' -derivedDataPath build/macos CODE_SIGNING_ALLOWED=NO build

test:
	TEST_RUNNER_PM_LIVE_API=$(PM_LIVE_API) xcodebuild test -project $(PROJECT) -scheme $(SCHEME) -configuration Debug \
		-destination 'platform=macOS' -derivedDataPath build/macos CODE_SIGNING_ALLOWED=NO

run: build-mac
	pkill -x PM || true
	open build/macos/Build/Products/Debug/PM.app

install-mac:
	./scripts/install_mac.sh

check:
	bash -n scripts/install_mac.sh
	bash -n scripts/version.sh
