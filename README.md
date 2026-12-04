# PAM Research Studio

PAM Research Studio is a Windows desktop workbench for passive acoustic mapping (PAM). I built it for my MRes project in Bioengineering at Imperial College London to test how emitter geometry, receiver layout, sound-speed assumptions, and temporal gating change localization from ultrasound RF data.

The motivation was simple: when comparing passive beamformers, it is easy to accidentally change the capture window, grid spacing, or filter settings between runs. Here, forward simulations stay immutable as HDF5 RF captures, while reconstructions, spectral analyses, and peak metrics track their exact provenance in SQLite. Everything in the core pipeline runs offline on CPU using Python (`numpy`, `scipy`, `h5py`) behind an Electron and React desktop shell.

**Aisy Fawwaz · MRes Bioengineering · Imperial College London**

![Multi-channel RF power spectral density and broadband TEA spatial map in the dark instrument theme](docs/images/spectral-dark.png)

## Interface and workflow

The workspace opens as a multi-tab desktop instrument with calibrated Light (**Lab Studio**) and Dark (**Instrument Obsidian**) themes. Rather than hiding parameters inside dialog boxes, scene geometry, solver selection, and reconstruction settings sit alongside the plots.

**Geometry and forward models.**
In **Scene**, you lay out microbubble emitters and up to 1,024 receive channels (1 to 8 arrays) on a true 1:1 millimetre CAD canvas. Arrays support linear, concave, convex, and arbitrary element coordinates as well as multi-array presets (`orthogonal`, `opposed`, `3-array surround`, `4-array cage`, `concave focused`). A live telemetry panel reports wavelength, pitch-to-wavelength grating-lobe ratio, Fresnel distance, and diffraction limits. For quick checks, a native analytic straight-ray simulator generates synthetic RF directly on CPU. When you want nonlinear bubble dynamics or heterogeneous propagation, the **Model builder** lets you wire optional `jbubble`, `j-Wave`, and single-slice CT Hounsfield maps together into a coupled pipeline.

| CAD Scene & Multi-Array Presets (Dark) | Proportional Multi-Array Edit (Light) | Coupled Model Builder (Light) |
|---|---|---|
| ![4-array surround cage in 1:1 physical CAD scene](docs/images/scene-cad-dark.png) | ![Equal-scale three-array geometry and entity table in light theme](docs/images/cad-multi-array-light.png) | ![Visual block graph coupling jBubble dynamics to j-Wave propagation](docs/images/workflow-coupled.png) |

**Reconstruction and spectral diagnostics.**
From any saved HDF5 capture, the **Reconstruction** view computes passive DAS, TEA, CF-DAS, RCB, ATP, and an experimental convex Sparse L1 solver on the same raw or SciPy SOS-conditioned RF, using either homogeneous straight-ray delays or optional CT slowness delays. Maps can be inspected one by one with lateral/axial line profiles or tiled side by side. The **Spectral** tab adds multi-channel one-sided Welch/Hann PSD curves and band-selective spatial DAS/TEA reconstruction over subharmonic, fundamental, harmonic, ultraharmonic, broadband, and custom intervals. Spectral indices are kept strictly descriptive and are never presented as safety thresholds or blood-brain barrier opening classifiers.

**Peak matching, studies, and exports.**
Peak finding and distance-gated one-to-one matching against ground truth run downstream of linear map calculation, so tuning the detection threshold or matching tolerance never alters saved beamformer outputs. In **Benchmark** and **Studies**, you can measure `gCNR`, half-power widths, ROI energy concentration, Cartesian parameter sweeps, sampled convergence, and seeded Monte Carlo trials, then export ZIP bundles, CSV/JSON tables, multi-page PDF reports, or VP8 WebM bubble/field replays with SHA-256 inventories.

| Reconstruction & Matched Profiles (Dark) | Matched Benchmark Scorecard (Light) |
|---|---|
| ![RCB linear map with lateral and axial profiles and measurements table](docs/images/instrument-dark.png) | ![PAM Benchmark view showing matched F1, RMSE, gCNR, and comparison deltas](docs/images/pam-benchmark.png) |

## Example fixture

A bundled three-source synthetic fixture demonstrates why reporting localization error without detection counts can mislead. A 64-channel aperture was reconstructed onto a 97 × 97 grid over a three-emitter scene of unequal amplitudes, evaluated at a −12 dB peak threshold, 2 mm minimum peak separation, and 2 mm matching tolerance:

- **ATP** matched all **3 of 3** sources with **0 unmatched peaks** and **0.194 mm** matched RMSE.
- **DAS** and **CF-DAS** matched all 3 sources at the same threshold but generated **7 extra unmatched peaks**.
- **TEA** matched **1 of 3** sources.

You can inspect the full outputs in [the generated PDF report](examples/multiple_sources/localization.pdf), [the per-method CSV table](examples/multiple_sources/selected.csv), and [the fixture notes](examples/multiple_sources/README.md).

<details>
<summary>View saved three-source ATP peak-matching table</summary>

![ATP reconstruction matching all three unequal sources within 0.32 mm](docs/images/multiple-source-pam.png)

</details>

## External cross-solver bridge: PAMBench v0.1 (Beta)

To evaluate Studio solvers against external reference suites without hardcoding external files or biasing reconstructions, the **PAMBench (Beta)** tab inspects external PAMBench v0.1 HDF5+JSON suite folders or schema-compliant lab captures directly from disk. During evaluation it checks RF SHA-256 hashes, keeps `gt_hidden/*.json` strictly isolated from Track A (`DAS`, `TEA`, `CF-DAS`, `RCB`) and Track B (`ATP`) reconstructors, plots empirical error CDFs and per-stratum diagnostics, compares results against linked `pilot_summary.csv` baselines, and supports one-click RF import into a regular Studio project.

![Beta PAMBench validation tab showing empirical error CDF and stratum breakdown](docs/images/pambench-beta-light.png)

In a read-only run against my external PAMBench v0.1 in-silico suites (`128` channels, `0.30 mm` pitch, `12 MHz` sampling, `1 MHz` burst, `2.0 mm` matching tolerance):

- **CI smoke suite (`12` cases, 12/12 SHA-256 verified):** Studio `TEA` and `CF-DAS` matched the reference `pilot_summary.csv` median Euclidean error to machine precision across `dev_val` (`0.158 mm`), `local_test` (`0.292 mm`), and `transfer_alt` (`0.863 mm`). Over a 36-case stratified subset of `pilot_v0.1` (`36/36` verified, `80.5 s` total for fast solvers), median errors and recalls were:

| Method | Track | Median error (mm) | P90 error (mm) | Recall (≤ 2 mm) | Null-noise FAR |
|---|---|---:|---:|---:|---:|
| ATP | B | 0.403 | 0.613 | 95.3% | 27.3% |
| Passive DAS | A | 0.462 | 1.068 | 95.3% | 9.1% |
| CF-DAS | A | 0.499 | 1.044 | 79.1% | 0.0% |
| TEA | A | 0.560 | 1.152 | 86.0% | 0.0% |

Running these external suites surfaced several real failure modes that remain open:

1. **Weak-source suppression in CF-DAS:** coherence weighting suppresses fainter secondary emitters next to stronger ones, dropping recall on unequal lateral pairs to `50.0%` (`0.0` weak-source recall) on both suites.
2. **Axial Rayleigh merging in TEA and CF-DAS:** on `axial_pair_equal` in `pilot_v0.1`, recall drops to `72.2%` (`0.720 mm` median error), whereas short-pulse gating in `ATP` keeps `94.4%` recall (`0.321 mm`).
3. **Elevated null-noise false alarms in ATP:** sharp time-gated envelopes lower background tolerance, leaving `ATP` with a `27.3%` false-alarm rate on null noise captures in `pilot_v0.1` versus `0.0%` for `TEA` and `CF-DAS`.
4. **RCB CPU cost and subarray smoothing on 128 channels:** evaluated on the 4 `dev_val` cases of `ci_smoke`, Studio's spatial-smoothing `RCB` (`subarray = 16`) took a median `67.3 s` per case and shifted median error from the full-aperture reference `0.765 mm` to `1.557 mm` (`1.769 mm` on equal lateral pairs).

Because this bridge is labelled **Beta** and those benchmark suites are analytic in-silico fixtures (`analytic_synthetic`), agreement here only verifies numerical solver behaviour under simplified generators; it does not establish experimental accuracy in phantoms or tissue.

## Running on Windows

Install **Node.js 24+**, **pnpm 11.25**, and **uv**, then run from the repository root:

```powershell
uv sync --locked --python 3.13
pnpm install --frozen-lockfile
npm run dev
```

The development launcher picks Vite's active loopback port and allocates a fallback port automatically if `5173` is already in use, keeping a separate Electron profile per origin and isolating the local FastAPI sidecar with an ephemeral bearer token.

From the desktop app:

1. Use **New** in an empty folder to create a project, load a **Preset**, press **Simulate (`F5`)** to write RF data, and **Reconstruct (`F6`)** to map all selected beamformers.
2. Open **File → Import experiment** and pick [the bundled three-source ZIP](examples/multiple_sources/experiment.zip) to inspect saved reconstructions without rerunning simulation, or recalculate from CLI:

```powershell
uv run python -m pamstudio.cli reproduce examples/multiple_sources/experiment_files_8ac778cf
```

3. To inspect an external PAMBench v0.1 directory, switch to the **PAMBench (`BETA`)** tab, open the dataset folder, run blind evaluation on fast Track A/B methods first, and click **Import RF** on any case to move it into your project.

Optional external solvers live in separate Python environments so the core CPU workspace stays lightweight. After installing them, restart Electron:

```powershell
pwsh -File scripts/setup-jwave.ps1
pwsh -File scripts/setup-jbubble.ps1
```

Hardware notes and version pins are in [the j-Wave adapter notes](adapters/jwave/README.md), [the jbubble adapter notes](adapters/jbubble/README.md), and [the coupled workflow notes](docs/WORKFLOW_AND_COUPLING.md).

## Verification, limitations, and references

Automated tests use synthetic fixtures only and never touch clinical systems or external private datasets:

```powershell
uv run --locked ruff check engine
uv run --locked pytest -q engine/tests
npm test
pnpm test:e2e
```

At the latest verified build (`0.11.0`): Ruff passed with zero issues, `pytest` passed **98** engine tests, Vitest passed **41** unit tests across 6 TypeScript suites, `npm run build` compiled with zero errors or bundler warnings, and Playwright passed **20** native Electron end-to-end tests across 8 specs.

Current model boundaries are documented alongside the code: the built-in simulator and coupled j-Wave backend assume two-dimensional scalar acoustics (`j-Wave` uses 2D Fourier k-space grids and a one-way equivalent volume-flow line source from spherical `jbubble` Keller-Miksis radial dynamics), while CT reconstruction maps single-slice Hounsfield units to nominal fluid properties using straight-ray delays without refraction or multipath correction. Sparse L1 fits cross spectra at a single carrier frequency over at most 256 aperture baselines. Native Windows CPU execution is the verified target; WSL and GPU offload are not claimed.

Detailed equations, parameter definitions, and solver references are collected in:

- [Scientific method definitions](docs/scientific-methods/reference.md)
- [Peak detection and truth matching](docs/PEAK_DETECTION.md)
- [PAM Benchmark metrics and provenance](docs/PAM_BENCHMARK.md)
- [Bubble dynamics replay](docs/BUBBLE_DYNAMICS.md)
- [Receive DSP conditioning and CT properties](docs/DSP_AND_CT.md)
- [Parameter sweeps and Monte Carlo studies](docs/RESEARCH_STUDIES.md)
- [Third-party library and method notices](LICENSES_THIRD_PARTY.md) and [citation metadata](CITATION.cff)

## License

Original project code is licensed under the [MIT License](LICENSE).
