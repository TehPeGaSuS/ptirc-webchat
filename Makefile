.PHONY: all build

# Clean install of the locked dependencies, then the production build in dist/.
all build:
	npm ci --no-audit --no-fund && npm run build
