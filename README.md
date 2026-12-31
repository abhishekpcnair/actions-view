<div align="center">

<img src="docs/assets/actions-view.svg" alt="actions-view" width="320">

**See which GitHub Actions jobs and steps would run, and why.**

[Live demo](https://abhishekpcnair.github.io/actions-view/) · [Get started](#get-started) · [Examples](#examples) · [Supported](#supported) · [Limits](#limits)

</div>

<img src="docs/assets/screenshot.jpg" alt="A workflow file and a push event on the left. On the right, its jobs drawn as a track diagram. One job is open and lists its steps, each with the reason it runs, is skipped or is unknown">

> [!WARNING]
> **actions-view is early pre-alpha.** It is written in [Blood](https://github.com/anomalyco/blood), which is pre-alpha too and changes often.
> It follows GitHub's documentation and has not been compared with real runs.

actions-view takes a workflow file and an event, and works out which jobs and steps run, which are skipped, and the reason for each one.

- **Nothing is uploaded.** The file is read by a WebAssembly module in your browser tab.
- **Every decision has a reason.** Each one links to the GitHub documentation for the rule behind it.
- **Unknown is an answer.** When the file cannot tell, the job or step shows as unknown. The page lists the values it needs, and you can fill them in.
- **Failures can be tried out.** Press "Fail it" on a job or a step to see what happens after it.

## Get started

Needs Blood 0.0.28, Clang 16+ and `wasm-ld`.

```sh
./build.sh
python3 -m http.server --directory web 8080
```

Then open `http://localhost:8080`. To run the tests:

```sh
blood test
```

Without Clang, use `blood test --engine vm`.

## Examples

### A skip that travels

`publish` needs only `package`, and `package` runs. On a push to a branch, `publish` is still skipped.

```yaml
on: push
jobs:
  audit:
    if: github.ref_type == 'tag'
  package:
    needs: audit
    if: always()
  publish:
    needs: package
```

The reason shown is: "Skipped because `audit` was skipped earlier in the chain. The default check looks at every job before this one, not only at `needs`."

### A value only GitHub knows

`docs` depends on the output of another job, so it shows as unknown. The page asks for `needs.changes.outputs.docs`, and the job settles when you fill it in.

```yaml
jobs:
  changes:
    outputs:
      docs: ${{ steps.diff.outputs.docs }}
  docs:
    needs: changes
    if: needs.changes.outputs.docs == 'true'
```

### Steps after a failure

Fail `test` and the job fails, `ship` is skipped, and `upload logs` runs. Fail `lint` and the job goes on.

```yaml
steps:
  - name: lint
    run: npm run lint
    continue-on-error: true
  - name: test
    run: npm test
  - name: ship
    run: ./ship.sh
  - name: upload logs
    if: failure()
    run: ./upload-logs.sh
```

### A job that calls another file

The page makes no requests, so it asks you to paste the called file. Its jobs then show inside `deploy`, with `inputs.target` set.

```yaml
jobs:
  deploy:
    uses: ./.github/workflows/deploy.yml
    with:
      target: staging
```

### A matrix with exceptions

This makes four jobs: three from the lists after `exclude`, and one from `include`.

```yaml
strategy:
  matrix:
    os: [ubuntu-latest, macos-latest]
    node: [20, 22]
    exclude:
      - os: macos-latest
        node: 20
    include:
      - os: windows-latest
        node: 22
```

## Supported

| Area | What works |
|---|---|
| Events | All events in the GitHub documentation, each with its own `types` and its own `github.ref` |
| Filters | `branches`, `tags`, `paths` and their `-ignore` forms, `!` patterns, `types`, `workflows`, `cron` |
| Commit messages | `[skip ci]` and its variants |
| Manual inputs | Defaults, required inputs, choices, booleans |
| Jobs | The `needs` graph, including failures and skips that travel down the whole chain |
| Steps | `if`, `continue-on-error`, `steps.*` results, `env`, `runner.os` for GitHub-hosted labels, each matrix job on its own |
| Called workflows | Inputs with types and defaults, results, files that call other files up to ten levels |
| Matrix | Lists, `include`, `exclude`, `fromJSON` when its value is known, the 256-job limit |
| `if` operators | `!` `<` `<=` `>` `>=` `==` `!=` `&&` `\|\|`, brackets, indexing |
| `if` functions | `contains`, `startsWith`, `endsWith`, `format`, `join`, `fromJSON`, `case`, `success`, `failure`, `always`, `cancelled` |
| `if` contexts | `github` (common fields), `needs`, `inputs`, `vars` (you fill in the values), and in steps also `matrix`, `steps`, `env`, `job.status`, `runner.os` |

## Limits

These show as unknown, or are left out as described.

- What a step really does. Every step and job that runs is assumed to succeed unless you mark it as failed.
- Step and job outputs. The page asks for them when a condition needs one.
- Variables that an action sets for later steps. A `run` block that mentions `GITHUB_ENV` is noticed. An action, or a script file that a block starts, is not.
- Steps inside a composite action.
- Steps that run side by side (`background`, `parallel`). The job is shown, its steps are not.
- `github.ref` for `merge_group`, `deployment` and `registry_package`.
- What a called workflow sees when a job before it failed or was skipped, and what the calling job reports when every job inside is skipped. The documentation does not say.
- Secrets passed to a called workflow are not checked.
- Jobs after a failed job that has `continue-on-error`. The documentation does not say what they see.
- `toJSON`, `hashFiles`, and less common `github.event` fields.
- YAML merge keys (`<<`).
- `concurrency`, environment approvals, cancelled runs, and approval for first-time contributors.
- Mistakes elsewhere in the file. Use a linter such as [actionlint](https://github.com/rhysd/actionlint) for that.

## Repository

| File or directory | Contents |
|---|---|
| [`event.blood`](event.blood) | The events, their types and their refs |
| [`trigger.blood`](trigger.blood), [`glob.blood`](glob.blood) | Whether the event starts the workflow, and filter patterns |
| [`condition.blood`](condition.blood), [`expr.blood`](expr.blood), [`context.blood`](context.blood) | Conditions, and what they can look up |
| [`matrix.blood`](matrix.blood) | Matrix expansion |
| [`plan.blood`](plan.blood) | The job graph, called files and the reasons |
| [`step.blood`](step.blood) | The steps of one job |
| [`request.blood`](request.blood), [`node.blood`](node.blood) | The event chosen on the page, and helpers over the YAML tree |
| [`api.blood`](api.blood) | WebAssembly export |
| [`web/`](web/) | The page and the drawing |

## Issues and license

Bug reports and ideas are welcome in issues. actions-view is [MIT licensed](LICENSE). Not affiliated with Anomaly or the Blood project.
