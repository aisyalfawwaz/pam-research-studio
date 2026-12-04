# PAM Research Studio

PAM Research Studio is a Windows desktop workbench for passive acoustic mapping (PAM). I developed it for my MRes project in Bioengineering at Imperial College London to study how source geometry, receiver configuration, and propagation assumptions affect localization from ultrasound RF data.

**Aisy Fawwaz · MRes Bioengineering · Imperial College London**

![ATP reconstruction of a three-source simulation with detected peaks and ground-truth markers](docs/images/multiple-source-pam.png)

## Research workflow

- **Simulate** a known scene and save the received RF. Configure up to 1,024 point receivers in linear, concave, convex, or custom layouts. Optional adapters run jbubble radial dynamics and j-Wave acoustic propagation, including a coupled two-dimensional model.
- **Reconstruct** passive DAS, TEA, CF-DAS, RCB, ATP, and experimental Sparse L1 maps from the same RF. Inspect channel traces and spectra, change the receive aperture or reconstruction grid, and compare methods on saved data.
- **Evaluate** detected peaks against ground truth with one-to-one matching and a configurable distance tolerance. Reports include matched and missed sources, unmatched peaks, and localization error. Parameter sweeps and Monte Carlo studies capture how results change across scenarios.
- **Export** experiment bundles with settings, run metadata, results, citations, and file hashes. CSV, JSON, and PDF reports support review of the saved results.

## Example result

A synthetic 64-channel experiment used three emitters with unequal amplitudes and a 97 × 97 reconstruction grid. On the shared RF data, ATP matched **3 of 3 sources**, with **0 unmatched peaks** and **0.194 mm matched-source RMSE**. The peak threshold was −12 dB relative to the map maximum, with 2 mm minimum peak separation and 2 mm ground-truth matching tolerance. Under the same detection settings, DAS and CF-DAS each matched all three sources and produced seven unmatched peaks. TEA matched one source.

This fixture demonstrates how the benchmark distinguishes localization error from detection performance. Each result depends on the simulated scene and chosen detection settings. The [experiment report](examples/multiple_sources/localization.pdf), [per-method results](examples/multiple_sources/selected.csv), and [reproduction guide](examples/multiple_sources/README.md) include the full settings and comparisons.

## Run on Windows

Install Node.js 24+, pnpm 11.25, and uv. From the repository root:

```powershell
uv sync --locked --python 3.13
pnpm install --frozen-lockfile
npm run dev
```

The launcher prints its local renderer URL and uses another loopback port if 5173 is occupied. Each development port has its own Electron profile. Projects stay in their selected folders.

In Electron, choose **New** and create a project in an empty directory, or **Open** an existing project. Load **Preset**, choose **Simulate (F5)** to generate RF, and choose **Reconstruct (F6)** to calculate PAM maps. Open **Benchmark** to inspect the result against ground truth. The built-in analytic solver runs locally on CPU after setup.

In **Model builder**, use the illustrated block library to assemble a pipeline. **Arrange** groups connected stages from source to results. In **Scene**, change **Element layout** under the receive-array controls. Custom arrays accept one local `x,z` pair in millimetres per row. Enable **Sparse L1** under **Analysis** or select it on a reconstruction block.

To inspect the three-source run, choose **File → Import experiment** and select [the experiment ZIP](examples/multiple_sources/experiment.zip). To recalculate its maps from the command line:

```powershell
uv run python -m pamstudio.cli reproduce examples/multiple_sources/experiment_files_8ac778cf
```

For optional solvers, install the separate runtimes and restart Electron:

```powershell
pwsh -File scripts/setup-jwave.ps1
pwsh -File scripts/setup-jbubble.ps1
```

See the [j-Wave adapter](adapters/jwave/README.md), [jbubble adapter](adapters/jbubble/README.md), and [coupled workflow](docs/WORKFLOW_AND_COUPLING.md) for supported configurations.

## Methods and validation

The reference tests cover receive-delay alignment, units, channel order, ground-truth matching, and experiment export and reimport. Run the following from the repository root:

```powershell
uv run pytest
pnpm test
pnpm test:e2e
```

The coupled model uses one-way, spherical bubble dynamics and two-dimensional fluid acoustics. CT experiments use HU-derived acoustic properties, with an optional straight-ray delay approximation. The included benchmarks evaluate simulated data for research and education. See the [method definitions](docs/scientific-methods/reference.md), [peak evaluation](docs/PEAK_DETECTION.md), [CT and receive filtering](docs/DSP_AND_CT.md), and [parameter studies](docs/RESEARCH_STUDIES.md) for assumptions and reproducible examples.

Scientific methods and upstream libraries are credited in the [third-party notices](LICENSES_THIRD_PARTY.md) and the exported bibliographies. Software citation metadata is in [CITATION.cff](CITATION.cff).

## License

Original project code is licensed under the [MIT License](LICENSE).
