import { test, expect, _electron as electron } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

function createTempPAMBenchSuite(rootDir: string) {
  const python = path.resolve(
    ".venv",
    process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
  );
  const script = [
    "import hashlib, json, pathlib, h5py, numpy as np",
    "root = pathlib.Path(r'" + rootDir.replace(/\\/g, "\\\\") + "')",
    "suite = root / 'data' / 'synthetic_smoke'",
    "(suite / 'rf').mkdir(parents=True, exist_ok=True)",
    "(suite / 'gt_hidden').mkdir(parents=True, exist_ok=True)",
    "fs, n_ch, n_samp, t0, c_nom, pitch = 12e6, 32, 576, 2e-5, 1500.0, 0.0005",
    "elem_pos = np.zeros((n_ch, 3)); elem_pos[:, 0] = (np.arange(n_ch) - (n_ch - 1) / 2.0) * pitch",
    "elem_ori = np.zeros((n_ch, 3)); elem_ori[:, 2] = 1.0",
    "gx = np.linspace(-0.012, 0.012, 25); gz = np.linspace(0.018, 0.042, 25)",
    "vmask = np.ones((len(gz), len(gx)), dtype=bool)",
    "time = t0 + np.arange(n_samp) / fs",
    "specs = [",
    "  ('pb_e2e_0000', 'dev_val', 'single_source', [(0.001, 0.028, 1.0)], 1500.0, 18.0, 0),",
    "  ('pb_e2e_0001', 'dev_val', 'null_noise', [], 1500.0, None, 0),",
    "  ('pb_e2e_0002', 'local_test', 'lateral_pair_equal', [(-0.004, 0.030, 1.0), (0.004, 0.030, 1.0)], 1500.0, 18.0, 0),",
    "  ('pb_e2e_0003', 'transfer_alt', 'transfer_alt', [(0.0, 0.030, 1.0)], 1620.0, 18.0, 0),",
    "]",
    "acqs = []",
    "for cid, sp, strat, srcs, c_true, snr, drop in specs:",
    "  rng = np.random.default_rng(sum(map(ord, cid)))",
    "  rf = np.zeros((n_ch, n_samp)); gts = []",
    "  for sx, sz, amp in srcs:",
    "    onset = 2e-6 + np.hypot(sx, sz) / c_true + 1.5e-5",
    "    loc = np.linspace(-1.5e-6, 1.5e-6, int(round(3e-6 * fs)) + 1)",
    "    w = amp * np.cos(2 * np.pi * 1e6 * loc) * np.exp(-0.5 * (loc / 0.6e-6) ** 2)",
    "    dists = np.linalg.norm(elem_pos - [sx, 0, sz], axis=1)",
    "    for ch in range(n_ch): rf[ch] += np.interp(time - dists[ch] / c_true, loc + onset, w, left=0, right=0)",
    "    gts.append({'x_m': sx, 'y_m': 0.0, 'z_m': sz, 'amplitude': amp, 'true_onset_s': onset, 'center_freq_hz': 1e6, 'duration_s': 3e-6, 'phase_rad': 0.0, 'reference_energy_v2s': 1e-6, 'position_uncertainty_m': 0.0})",
    "  if srcs and snr is not None: rf += rng.normal(0, np.sqrt(np.mean(rf**2)) * 10**(-snr/20), rf.shape)",
    "  else: rf = rng.normal(0, 0.05, rf.shape)",
    "  p = suite / 'rf' / f'{cid}.h5'",
    "  with h5py.File(p, 'w') as h5:",
    "    h5.attrs.update(schema_version='0.1.0', coordinate_convention='right_handed_xyz_metres_z_depth', sampling_rate_hz=fs, capture_start_s=t0, nominal_sound_speed_m_s=c_nom, rf_units='V', gain_v_per_count=1.0)",
    "    h5.attrs['usable_band_hz'] = np.array([4e5, 2.2e6])",
    "    h5.create_dataset('rf', data=rf.astype(np.float32))",
    "    h5.create_dataset('element_positions_m', data=elem_pos)",
    "    h5.create_dataset('element_orientations', data=elem_ori)",
    "    h5.create_dataset('channel_mask', data=np.ones(n_ch, dtype=bool))",
    "    h5.create_dataset('grid_x_m', data=gx); h5.create_dataset('grid_z_m', data=gz)",
    "    h5.create_dataset('valid_spatial_mask', data=vmask)",
    "  (suite / 'gt_hidden' / f'{cid}.json').write_text(json.dumps({'schema_version':'0.1.0','condition_id':cid,'stratum':strat,'generator_family':'e2e','snr_db':snr,'true_sound_speed_m_s':c_true,'noise_sigma':0.05,'noise_type':'white','dropout_fraction':0.0,'clipped_fraction':0.0,'separation_axis':None,'separation_m':None,'amplitude_ratio':None,'coherent_pair':False,'label_provenance':'exact_synthetic','sources':gts}))",
    "  acqs.append({'condition_id':cid,'split':sp,'acquisition_group_id':'g_'+cid,'lab_id':'e2e','rf_relpath':f'rf/{cid}.h5','rf_sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'track_eligibility':['A'],'sampling_rate_hz':fs,'n_channels':n_ch,'n_samples':n_samp,'nominal_sound_speed_m_s':c_nom,'usable_band_hz':[4e5,2.2e6],'rf_units':'V','gain_v_per_count':1.0,'capture_window_s':[t0, t0+(n_samp-1)/fs],'fov_m':{'x_min':-0.012,'x_max':0.012,'z_min':0.018,'z_max':0.042},'track_b_metadata':None,'calibration_provenance':None})",
    "(suite / 'manifest_public.json').write_text(json.dumps({'schema_version':'0.1.0','suite_name':'synthetic_smoke','created_utc':'2026-12-03T00:00:00Z','license':'MIT','coordinate_convention':'right_handed_xyz_metres_z_depth','lab_manifest':{'lab_id':'e2e','tier':'analytic_synthetic','hardware_summary':'32ch'},'label_provenance_by_endpoint':{'detection':'exact_synthetic','localization':'exact_synthetic','separation':'exact_synthetic','cloud_extent':'unavailable','relative_energy':'exact_synthetic','calibrated_energy':'unavailable'},'acquisitions':acqs}))",
    "res = root / 'results' / 'synthetic_smoke'; res.mkdir(parents=True, exist_ok=True)",
    "(res / 'pilot_summary.csv').write_text('split,method,n_cases,n_failed,ap,froc_0.1,froc_0.5,froc_1.0,recall_at_tau,null_far_at_tau,eucl_err_median_mm,lat_err_median_mm,ax_err_median_mm,fwhm_lat_mm,fwhm_ax_mm\\ndev_val,tea_das (A),2,0,1,1,1,1,1,0,0.4,0.2,0.3,1.2,7.0\\n')",
  ].join("\n");
  execFileSync(python, ["-c", script]);
}

test("Beta PAMBench v0.1 bridge: blind suite evaluation, failure modes, CSV export, and 1-click RF import", async ({}, info) => {
  test.setTimeout(150000);
  const folder = await mkdtemp(path.join(tmpdir(), "pam-pambench-e2e-"));
  const project = path.join(folder, "studio_project");
  const datasetRoot = path.join(folder, "pambench_root");
  await mkdir(project);
  await mkdir(datasetRoot);
  createTempPAMBenchSuite(datasetRoot);

  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: [`--user-data-dir=${path.join(folder, "profile")}`, "."],
    env,
    timeout: 60000,
  });
  let page = await app.firstWindow();
  const errors: string[] = [];

  try {
    await expect
      .poll(
        () => {
          const p = app
            .windows()
            .find((w) => w.url() === "app://studio/index.html");
          if (p) page = p;
          return !!p;
        },
        { timeout: 60000 },
      )
      .toBe(true);
    page.on("pageerror", (e) => errors.push(e.message));
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL() === "app://studio/index.html")
        ?.setPosition(-3000, 0);
    });

    await expect(
      page.getByRole("button", { name: "New", exact: true }),
    ).toBeEnabled();
    await app.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [target],
      });
    }, project);
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page
      .getByRole("dialog", { name: "New project", exact: true })
      .getByRole("button", { name: "Create", exact: true })
      .click();

    await page.getByRole("tab", { name: /PAMBench/ }).click();
    await expect(
      page.getByText("Beta Cross-Solver & Dataset Bridge"),
    ).toBeVisible();

    // Open synthetic PAMBench dataset root via mocked folder dialog
    await app.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [target],
      });
    }, datasetRoot);
    await page
      .getByRole("button", { name: "Open dataset folder…", exact: true })
      .first()
      .click();

    await expect(page.getByText("4 acquisitions")).toBeVisible();
    await page
      .getByRole("button", { name: "Run validation", exact: true })
      .click();

    await expect(
      page.getByRole("img", { name: "PAMBench localization error CDF" }),
    ).toBeVisible({ timeout: 30000 });
    await expect(
      page.getByRole("img", { name: "PAMBench error and recall by stratum" }),
    ).toBeVisible();
    await expect(
      page.getByRole("table", { name: "Head-to-head reference comparison" }),
    ).toBeVisible();
    await expect(
      page.getByText("Detected failure modes & physical regimes"),
    ).toBeVisible();

    await page.screenshot({ path: info.outputPath("pambench-beta-light.png") });
    await page
      .getByRole("button", { name: "Toggle dark appearance", exact: true })
      .click();
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL() === "app://studio/index.html")
        ?.setSize(1024, 720);
    });
    await expect
      .poll(() => page.evaluate(() => window.innerWidth))
      .toBeLessThanOrEqual(1030);
    await page.screenshot({ path: info.outputPath("pambench-beta-dark.png") });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1,
      ),
    ).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollHeight <= window.innerHeight + 1,
      ),
    ).toBe(true);

    // Export CSV
    const csvOut = path.join(folder, "pambench-report.csv");
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: target,
      });
    }, csvOut);
    await page.getByRole("button", { name: "Export CSV", exact: true }).click();
    await expect
      .poll(async () => {
        try {
          return (await readFile(csvOut, "utf-8")).length;
        } catch {
          return 0;
        }
      })
      .toBeGreaterThan(100);

    // 1-click RF import into open Studio project -> opens RF Explorer
    await page
      .getByRole("button", { name: "Import RF", exact: true })
      .first()
      .click();
    await expect(page.getByRole("img", { name: /RF overview;/ })).toBeVisible({
      timeout: 20000,
    });
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
});
