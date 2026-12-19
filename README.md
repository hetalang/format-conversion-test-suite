# Format Conversion Test Suite

This repository provides a reproducible build test for model format conversion
using the [SBML Semantic Test Suite](https://github.com/sbmlteam/sbml-test-suite).

[![Heta project](https://img.shields.io/badge/%CD%B1-Heta_project-blue)](https://hetalang.github.io/)
[![GitHub issues](https://img.shields.io/github/issues/hetalang/format-conversion-test-suite.svg)](https://github.com/hetalang/format-conversion-test-suite/issues/)
[![GitHub license](https://img.shields.io/github/license/hetalang/format-conversion-test-suite.svg)](https://github.com/hetalang/format-conversion-test-suite/blob/master/LICENSE)

```text
SBML → Heta → canonical JSON + DynMS
```

Each selected SBML case is built with `heta-compiler`. The suite records whether
the build produced its canonical JSON and DynMS artifacts; it does not compare
generated files with stored baselines and does not validate numerical
simulations.

## Report viewer

The dependency-free [Report viewer](https://hetalang.github.io/format-conversion-test-suite/report/)
loads a local `report.json` or a public report URL. Its files are in
[`viewer/`](viewer/); see [`viewer/README.md`](viewer/README.md) for usage.

## Configuration

[`config/options.json`](config/options.json) is the source of truth for the
SBML Semantic Test Suite version, archive URL, checksum, and extraction target.

Check that this configuration is valid and that the archive URL is reachable:

```sh
npm run verify:config
```

## Prepare cases

Download and verify the configured SBML archive:

```sh
npm run fetch:sbml
```

Create `cases/index.json` from the downloaded suite:

```sh
npm run index:sbml
```

The index contains available SBML paths, source metadata, and the pinned
test-suite identity. Each case also has normalized simulation settings,
including time grids where a case defines one, tolerances, selected
amount/concentration variables, and repository-relative paths to the original
settings file and reference CSV. Steady-state cases have no `timeCourse` field.
For each available SBML version, `simulation.speciesOutputsByInputField` records
each requested species' compartment, its value type in the model, and the value
type requested by the reference CSV. The model type is amount when
`hasOnlySubstanceUnits="true"` or the compartment has `spatialDimensions="0"`;
otherwise it is concentration.
The reference values themselves remain in the downloaded Semantic Test Suite.
Both `cases/` and `results/` are generated and ignored by Git.

## Build a report

```sh
npx fcts sbml-report --source=cases/index --input-field=sbmlL3V2Path \
  --target=results/candidate --concurrency=1 --skip=0 --limit=10
```

The target directory is recreated for each run. `report.json` records the
conversion description, generator and run metadata, command parameters, build
status for every selected case, and relative paths to artifacts from successful
builds. After a successful compiler build, canonical JSON and DynMS artifacts
are validated against the `heta-compiler/heta-json-schema` and
`heta-compiler/dynms-schema` exports. A schema violation marks the case as
`failed` while preserving `buildStatus: "success"` and validation errors.
The target also receives `badge.json`, which is compatible with the
[Shields endpoint badge](https://shields.io/badges/endpoint-badge). It contains
successful assessed cases over all assessed cases; `not-evaluated` cases are
excluded.

`--input-field` accepts `sbmlL3V2Path` (default), `sbmlL3V1Path`, or
`sbmlL2V5Path`. To build cases while excluding selected tags from assessment, use
`--skip-component-tags` and `--skip-test-tags`; matching cases keep their build
result but receive status `not-evaluated`. Excluded cases do not affect the
overall report status: a report is `success` when every assessed case succeeds.

## Simulate DynMS output

The simulation command creates the same per-case Heta project structure
as the conversion report, then passes that project to DynMSR `heta_load()`.
DynMSR performs the Heta-to-DynMS import, runs mrgsolve with the indexed time
grid, and compares the result with the Semantic Test Suite CSV. The solver uses
one tenth of the case's absolute and relative tolerances; comparison uses the
original case tolerances.
Output times are compared with a fixed absolute tolerance of `1e-6`.
The mrgsolve solver uses `hmax = 0.01` and `maxsteps = 100000` for every
simulation.
When the reference requests a different species value type, the runner uses the
compartment size at each output time to convert amount to concentration or vice
versa. The generated `simulation.csv` uses the reference's variable names and
value types:

```sh
npx fcts sbml-dynmsr-simulation --source=cases/index --input-field=sbmlL3V2Path \
  --target=results/simulation --concurrency=1 --limit=10
```

Before it begins, the command checks that DynMSR is installed in the active R
library, verifies the DynMSR interface and required R packages, and records the
installed DynMSR version. An interface or dependency error
stops the command before it recreates the report target. The command
supports `sbmlL2V5Path` (the default), `sbmlL3V1Path`, and `sbmlL3V2Path`.
Each simulated variable also receives a PNG plot that overlays the reference
and DynMSR/mrgsolve result; plots are retained even when comparison fails.
Build, format, and simulation failures are recorded per case; the command
continues through the selected cases and writes the report.

## Simulate with HetaSimulator.jl

The HetaSimulator backend builds the same per-case Heta project and loads it
with `HetaSimulator.load_platform()`. It creates a scenario with
`events_save=(false, false)`, uses the indexed output grid as `saveat`, and
runs with one tenth of the case tolerances and `dtmax = 0.01`. It compares its
CSV output using the original tolerances. Amount/concentration output conversion
follows the same rules as the DynMSR backend. The compiler version returned by
`HetaSimulator.heta_version()` is recorded as `environment.hetaVersion`, alongside
the active `environment.hetaSimulatorVersion`. It uses
Julia's `Plots` package to retain one PNG per simulated variable, with reference
and HetaSimulator.jl output overlaid. One Julia process loads the required
packages once and simulates selected cases sequentially; `--concurrency` only
affects the Node.js preparation of case input files. Julia prints live
per-case progress as `Simulating case <id> (<current>/<total>)... OK.` and renders
PNG plots off-screen without opening plot windows.
Reference and simulation CSV values expressed as `INF`, `-INF`, or `NaN` are
compared as IEEE non-finite values.

```sh
npx fcts sbml-hetasimulator-simulation --source=cases/index --input-field=sbmlL3V2Path \
  --target=results/hetasimulator-simulation --concurrency=1 --limit=10
```

Add `--useCSwitcher` to this command to set `useCSwitcher: true` in each
generated SBML include. The option is off by default and its value is recorded
in `report.json` under `command.useCSwitcher`.

The command supports `sbmlL2V5Path` (the default), `sbmlL3V1Path`, and
`sbmlL3V2Path`, plus the standard component and test tag exclusion options.

## GitHub Actions

The manual **Verify heta-compiler conversion** workflow downloads and indexes
the SBML suite, builds L3V2 and L2V5 reports for the chosen heta-compiler ref,
and fails if any selected case has status `failed`. It uploads the generated
build reports for inspection.

## License

See [LICENSE](LICENSE).

## Simulate with DBSolve

On Windows, install a DBSolve CLI build with its matching runtime files and
`bl.slv` alongside it. Rebuild the index with `npm run index:sbml`, then run:

```sh
npx fcts sbml-dbsolve-simulation --source=cases/index \
  --target=results/dbsolve-simulation --dbsolve="C:/path/to/dbsolve-cli.exe" \
  --skip-component-tags=StoichiometryMath,CSymbolDelay,EventWithDelay,AlgebraicRule \
  --skip-test-tags=FastReaction,VolumeConcentrationRates --limit=10
```

The target is deleted and recreated. `--skip` and `--limit` select cases in
index order after filtering for L2V1. The runner is sequential and uses
only L2V1. It imports each model, saves the SLV and both process logs, then
simulates on the reference grid and compares the requested columns using the
suite's absolute and relative tolerances. Output times must match within 1e-6.
The runner passes `--accuracy=1e-10` for every case, overriding the saved solver
tolerance. DBSolve uses this single value for both absolute and relative solver tolerances.
Reference tolerances remain separate and are used for comparison. Other solver
settings come from the imported model. For concentration-valued species, the runner
requests compartment size at every output time and multiplies by it when the
reference requests amount. `simulation.csv` contains the converted values;
`simulation.tsv` preserves the raw DBSolve output. Unsupported time grids
are marked `not-evaluated`. The runner compares amounts directly
for species in zero-dimensional compartments when the reference requests
amounts. For other amount-valued species, the runner reports an error because
the type of quantity returned by DBSolve is unverified.
Cases with unsupported variables, non-finite results, import or solver errors
are reported as failures. Tag exclusions are supported using
`--skip-component-tags` and `--skip-test-tags`. The report and badge follow the
other simulation commands; process arguments and exit details are retained.

Julia with the `JSON` and `Plots` packages generates a PNG overlay for each
available reference variable. One Julia process handles the whole report, and
the viewer links to the generated plots. Julia is found on `PATH` by default;
use `--julia=<executable>` to select a particular installation. Plotting errors
are recorded per case without changing the simulation or comparison status.
Plots are generated only when conversion and comparison could be performed;
an unsuccessful comparison still receives plots showing the differences.

To compile SBML with Heta before running DBSolve, use the separate command:

```sh
npx fcts sbml-heta-dbsolve-simulation --source=cases/index \
  --target=results/heta-dbsolve --dbsolve="C:/path/to/dbsolve-cli.exe" --limit=10
```

This command requires `heta` on `PATH`. It supports `sbmlL3V2Path` (the
default), `sbmlL3V1Path`, `sbmlL2V5Path`, and `sbmlL2V1Path` through
`--input-field`. The runner filters by this field before applying `--skip`
and `--limit`.
It creates the same Heta input module as the other Heta runners and uses
`heta build --export=DBSolve` to produce SLV26. The older `SLV` exporter
cannot handle some initial-value expressions generated by SBML import.
Each case retains the Heta input, build log, and exported SLV when available.
The DBSolve run uses the same solver accuracy, reference grid, and Julia
plots as the direct workflow. The comparison converts species quantities
using the type of the exported SBML symbol and the simulated compartment
size when the reference requests a different type.
