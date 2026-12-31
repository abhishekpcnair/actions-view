export const samples = [
  {
    name: "Build, test, deploy",
    files: "src/app.js\nREADME.md",
    text: `name: Release train
on:
  push:
    branches: [main, "releases/**"]
    paths-ignore: ["docs/**"]
  pull_request:
  workflow_dispatch:
    inputs:
      target:
        description: Where to deploy
        type: choice
        options: [staging, production]
        default: staging

jobs:
  changes:
    runs-on: ubuntu-latest
    outputs:
      docs: \${{ steps.diff.outputs.docs }}
    steps: []

  lint:
    runs-on: ubuntu-latest
    steps: []

  test:
    needs: [changes, lint]
    strategy:
      matrix:
        os: [ubuntu-latest, windows-latest, macos-latest]
        node: [20, 22]
        exclude:
          - os: macos-latest
            node: 20
        include:
          - os: ubuntu-latest
            node: 24
            experimental: true
    runs-on: \${{ matrix.os }}
    steps: []

  docs:
    needs: changes
    if: needs.changes.outputs.docs == 'true'
    runs-on: ubuntu-latest
    steps: []

  deploy:
    needs: test
    if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request'
    runs-on: ubuntu-latest
    steps: []

  smoke:
    needs: deploy
    runs-on: ubuntu-latest
    steps: []

  report:
    needs: [test, deploy]
    if: \${{ failure() }}
    runs-on: ubuntu-latest
    steps: []

  cleanup:
    needs: [deploy, smoke]
    if: always()
    runs-on: ubuntu-latest
    steps: []
`,
  },
  {
    name: "Steps and a called file",
    open: ["build steps"],
    called: {
      "./.github/workflows/deploy.yml": `name: Deploy
on:
  workflow_call:
    inputs:
      target:
        type: string
        required: true
      dry-run:
        type: boolean

jobs:
  migrate:
    if: \${{ !inputs.dry-run }}
    runs-on: ubuntu-latest
    steps:
      - run: ./migrate.sh

  ship:
    needs: migrate
    runs-on: ubuntu-latest
    steps:
      - run: ./ship.sh "\$TARGET"

  announce:
    needs: ship
    if: inputs.target == 'production'
    runs-on: ubuntu-latest
    steps:
      - run: ./announce.sh
`,
    },
    text: `name: Steps and a called file
on: [push, release]

jobs:
  build:
    strategy:
      matrix:
        os: [ubuntu-latest, windows-latest]
    runs-on: \${{ matrix.os }}
    steps:
      - uses: actions/checkout@v5
      - id: cache
        uses: actions/cache@v4
      - name: Install
        if: steps.cache.outputs.cache-hit != 'true'
        run: npm ci
      - name: Lint
        run: npm run lint
        continue-on-error: true
      - name: Test
        run: npm test
      - name: Sign the installer
        if: runner.os == 'Windows'
        run: ./sign.ps1
      - name: Upload logs
        if: failure()
        run: ./upload-logs.sh

  staging:
    needs: build
    uses: ./.github/workflows/deploy.yml
    with:
      target: staging
`,
  },
  {
    name: "The skip that travels",
    text: `name: The skip that travels
# "publish" needs only "package", and "package" runs.
# It is still skipped, because "audit" was skipped further up.
on: push

jobs:
  audit:
    if: github.ref_type == 'tag'
    runs-on: ubuntu-latest
    steps: []

  package:
    needs: audit
    if: always()
    runs-on: ubuntu-latest
    steps: []

  publish:
    needs: package
    runs-on: ubuntu-latest
    steps: []

  publish-fixed:
    needs: package
    if: \${{ !cancelled() && needs.package.result == 'success' }}
    runs-on: ubuntu-latest
    steps: []
`,
  },
  {
    name: "Tags and paths",
    text: `name: Tags and paths
on:
  push:
    tags: ["v[0-9]+.[0-9]+.[0-9]+", "!v0.*"]
  pull_request:
    types: [opened, labeled]
    paths: ["src/**", "!src/**/*.md"]

jobs:
  check:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    steps: []

  release:
    if: startsWith(github.ref, 'refs/tags/')
    runs-on: ubuntu-latest
    steps: []

  preview:
    needs: check
    if: contains(github.event.pull_request.labels.*.name, 'preview')
    runs-on: ubuntu-latest
    steps: []
`,
  },
];
