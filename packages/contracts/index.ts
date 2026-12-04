import { z } from "zod";

export const uuid = z.string().uuid();
export const actions = [
  "health",
  "demo",
  "projectInfo",
  "saveDraft",
  "simulate",
  "reconstruct",
  "job",
  "cancel",
  "runs",
  "run",
  "methods",
  "backends",
  "workflow",
  "saveWorkflow",
  "validateWorkflow",
  "runWorkflow",
  "live",
  "publicCT",
  "phantomCT",
  "wholeCT",
  "ctInfo",
  "benchmark",
  "evaluateBenchmark",
  "planStudy",
  "startStudy",
  "studies",
  "study",
  "resumeStudy",
  "spectral",
] as const;
export type Action = (typeof actions)[number];
export const arrayKinds = [
  "rf_processed",
  "trace_processed",
  "spectrum_processed",
  "dsp_response",
  "ct_mask",
  "wave",
  "wave_time",
  "bubble",
  "rf",
  "trace",
  "spectrum",
  "das",
  "tea",
  "cf",
  "rcb",
  "atp",
  "sparse",
  "difference",
] as const;
export type ArrayKind = (typeof arrayKinds)[number];
export const bubbleSettingsSchema = z
  .object({
    model: z.enum(["free", "lipid"]),
    radius_m: z.number().min(0.5e-6).max(10e-6),
    drive_pa: z.number().min(0).max(300e3),
    viscosity_pa_s: z.number().min(0.0001).max(0.01),
    ringdown_cycles: z.number().int().min(2).max(40),
    rtol: z.number().min(1e-10).max(1e-5),
  })
  .strict();
export const sourceSchema = z
  .object({
    x_m: z.number().finite().min(-0.1).max(0.1),
    z_m: z.number().min(0.001).max(0.15),
    emission_s: z.number().min(0).max(100e-6),
    amplitude: z.number().positive().max(10),
    bubble: bubbleSettingsSchema.nullable().optional(),
  })
  .strict();
export const configSchema = z
  .object({
    schema_version: z.literal("1.0"),
    receiver_offsets_m: z
      .array(
        z.tuple([
          z.number().min(-0.005).max(0.005),
          z.number().min(-0.005).max(0.005),
        ]),
      )
      .max(1024)
      .nullable()
      .optional(),
    ct: z
      .object({
        asset_id: z.string().regex(/^[a-f0-9]{64}$/),
        rows: z.number().int().min(8).max(1024),
        columns: z.number().int().min(8).max(1024),
        spacing_x_m: z.number().min(0.00005).max(0.005),
        spacing_z_m: z.number().min(0.00005).max(0.005),
        crop: z.tuple([
          z.number().int(),
          z.number().int(),
          z.number().int(),
          z.number().int(),
        ]),
        origin_x_m: z.number().min(-0.3).max(0.3),
        origin_z_m: z.number().min(-0.3).max(0.3),
        contrast: z.boolean(),
        bone_threshold_hu: z.number().min(100).max(1000),
        bone_hu: z.number().min(500).max(3000),
        bone_speed_m_s: z.number().min(1800).max(3500),
        bone_density_kg_m3: z.number().min(1200).max(2500),
      })
      .strict()
      .nullable()
      .optional(),
    processing: z
      .object({
        remove_dc: z.boolean(),
        detrend_linear: z.boolean(),
        filter_kind: z.enum(["none", "lowpass", "highpass", "bandpass"]),
        low_hz: z.number().positive().max(40e6),
        high_hz: z.number().positive().max(45e6),
        order: z.number().int().min(2).max(8),
        notch_hz: z.number().positive().max(45e6).nullable(),
        notch_q: z.number().min(2).max(100),
      })
      .strict()
      .nullable()
      .optional(),
    coupling: z
      .object({
        mode: z.literal("volume_flow_2d"),
        effective_length_m: z.number().min(1e-5).max(0.1),
        passband_hz: z.number().min(0.1e6).max(10e6),
      })
      .strict()
      .nullable()
      .optional(),
    arrays: z
      .array(
        z
          .object({
            name: z.string().min(1).max(40),
            elements: z.number().int().min(2).max(1024),
            pitch_m: z.number().min(0.00005).max(0.002),
            x_m: z.number().min(-0.1).max(0.1),
            z_m: z.number().min(-0.1).max(0.15),
            angle_deg: z.number().min(-180).max(180),
            shape: z.enum(["linear", "concave", "convex", "custom"]).optional(),
            radius_m: z.number().min(0.001).max(1).optional(),
            element_xz_m: z
              .array(
                z.tuple([
                  z.number().min(-0.15).max(0.15),
                  z.number().min(-0.15).max(0.15),
                ]),
              )
              .max(1024)
              .optional(),
          })
          .strict()
          .refine((a) => {
            const curved = a.shape === "concave" || a.shape === "convex";
            if (curved !== (a.radius_m !== undefined)) return false;
            if (
              a.radius_m !== undefined &&
              (a.elements - 1) * a.pitch_m > Math.PI * a.radius_m
            )
              return false;
            if (a.shape === "custom")
              return a.element_xz_m?.length === a.elements;
            return a.element_xz_m === undefined;
          }, "Array shape, radius and channel table must agree"),
      )
      .min(1)
      .max(8)
      .nullable()
      .optional(),
    bubble: z
      .object({
        model: z.enum(["free", "lipid"]),
        radius_m: z.number().min(0.5e-6).max(10e-6),
        drive_pa: z.number().min(0).max(300e3),
        viscosity_pa_s: z.number().min(0.0001).max(0.01),
        ringdown_cycles: z.number().int().min(2).max(40),
        rtol: z.number().min(1e-10).max(1e-5),
      })
      .strict()
      .nullable()
      .optional(),
    simulation: z
      .object({
        backend: z.literal("jwave"),
        spacing_m: z.number().min(0.00005).max(0.002),
        cfl: z.number().min(0.1).max(0.5),
        pml_cells: z.number().int().min(12).max(40),
        density_kg_m3: z.number().min(500).max(3000),
      })
      .strict()
      .nullable()
      .optional(),
    sound_speed_m_s: z.number().min(300).max(3000),
    channels: z.number().int().min(4).max(1024),
    pitch_m: z.number().min(0.00005).max(0.002),
    sampling_hz: z.number().min(1e6).max(100e6),
    samples: z.number().int().min(512).max(16384),
    capture_t0_s: z.number().min(-100e-6).max(100e-6),
    frequency_hz: z.number().min(0.1e6).max(10e6),
    duration_s: z.number().min(1e-6).max(20e-6),
    emission_kind: z.enum(["pulse", "harmonic", "broadband"]),
    bandpass_hz: z.tuple([z.number(), z.number()]).nullable(),
    spreading: z.boolean(),
    snr_db: z.number().min(-10).max(100).nullable(),
    seed: z.number().int().min(0).max(4294967295),
    sources: z.array(sourceSchema).min(1).max(8),
    active_channels: z.array(z.number().int()).nullable(),
    grid_x_min_m: z.number().min(-0.1).max(0.1),
    grid_x_max_m: z.number().min(-0.1).max(0.1),
    grid_z_min_m: z.number().min(0.001).max(0.15),
    grid_z_max_m: z.number().min(0.001).max(0.15),
    grid_n: z.number().int().min(17).max(192),
    gate_start_s: z.number().min(0).max(100e-6),
    gate_end_s: z.number().min(0).max(400e-6),
    gate_stride: z.number().int().min(1).max(16),
  })
  .strict()
  .refine((c) => c.samples * c.channels <= 8_388_608, {
    message:
      "RF exceeds the 64 MiB CPU capture budget; reduce samples or channels",
  });
export type Config = z.infer<typeof configSchema>;
export interface BackendInfo {
  id: "analytic" | "jwave" | "jbubble";
  ready: boolean;
  version: string;
  message: string;
  packages?: Record<string, string>;
  compute?: string;
  precision?: string;
  validation?: string;
}
export const jwaveDefaults = {
  backend: "jwave" as const,
  spacing_m: 0.0002,
  cfl: 0.3,
  pml_cells: 20,
  density_kg_m3: 1000,
};
export const bubbleDefaults = {
  model: "lipid" as const,
  radius_m: 2e-6,
  drive_pa: 100e3,
  viscosity_pa_s: 0.001,
  ringdown_cycles: 8,
  rtol: 1e-8,
};
export const analysisConfigFields = [
  "grid_x_min_m",
  "grid_x_max_m",
  "grid_z_min_m",
  "grid_z_max_m",
  "grid_n",
  "gate_start_s",
  "gate_end_s",
  "gate_stride",
  "active_channels",
  "processing",
] as const;
export function captureConfig(cfg: Config) {
  const result: Record<string, unknown> = { ...cfg };
  for (const key of analysisConfigFields) delete result[key];
  if (!result.simulation) delete result.simulation;
  if (!result.bubble) delete result.bubble;
  if (!result.coupling) delete result.coupling;
  if (!result.arrays) delete result.arrays;
  if (!result.processing) delete result.processing;
  if (!result.ct) delete result.ct;
  return result;
}
export const standardMethodKeys = ["das", "tea", "cf", "rcb", "atp"] as const;
export const methodKeys = [...standardMethodKeys, "sparse"] as const;
export type Method = (typeof methodKeys)[number];
export const analysisSchema = z
  .object({
    receive_model: z
      .enum(["homogeneous", "ct_slowness"])
      .default("homogeneous"),
    ray_step_m: z.number().min(0.00005).max(0.002).default(0.00025),
    assumed_sound_speed_m_s: z
      .number()
      .min(300)
      .max(3000)
      .nullable()
      .optional(),
    assumed_receiver_offsets_m: z
      .array(
        z.tuple([
          z.number().min(-0.005).max(0.005),
          z.number().min(-0.005).max(0.005),
        ]),
      )
      .max(1024)
      .nullable()
      .optional(),
    methods: z.array(z.enum(methodKeys)).min(1).max(6),
    cf_exponent: z.number().min(0).max(4),
    rcb_radius: z.number().min(0).lt(1),
    rcb_loading: z.number().min(1e-8).max(0.1),
    rcb_subarray: z.number().int().min(2).max(64),
    atp_timing_known: z.boolean(),
    atp_mode: z.enum(["emission", "plane_wave"]),
    atp_emission_s: z.number().min(-100e-6).max(200e-6),
    atp_window_s: z.number().min(0.1e-6).max(20e-6),
    atp_plane_z_m: z.number().min(-0.15).max(0.15),
    sparse_penalty: z.number().min(0.001).max(0.9).optional(),
    sparse_iterations: z.number().int().min(10).max(200).optional(),
  })
  .strict()
  .refine(
    (value) => new Set(value.methods).size === value.methods.length,
    "Duplicate method",
  );
export type Analysis = z.infer<typeof analysisSchema>;
export const sparseDefaults = {
  sparse_penalty: 0.08,
  sparse_iterations: 80,
} as const;
export const peakSettingsSchema = z
  .object({
    threshold_db: z.number().min(-80).max(0),
    min_separation_m: z.number().min(0.00005).max(0.05),
    match_tolerance_m: z.number().min(0.00005).max(0.05),
    max_peaks: z.number().int().min(1).max(128),
  })
  .strict();
export type PeakSettings = z.infer<typeof peakSettingsSchema>;
export const peakDefaults: PeakSettings = {
  threshold_db: -20,
  min_separation_m: 0.001,
  match_tolerance_m: 0.002,
  max_peaks: 32,
};
export const benchmarkSettingsSchema = z
  .object({
    roi_radius_m: z.number().min(0.0005).max(0.01),
    histogram_bins: z.number().int().min(8).max(256),
    peaks: peakSettingsSchema.optional(),
  })
  .strict();
export type BenchmarkSettings = z.infer<typeof benchmarkSettingsSchema>;
export const benchmarkRequestSchema = z
  .object({ run_id: uuid, settings: benchmarkSettingsSchema })
  .strict();
export const benchmarkEvaluationSchema = z
  .object({
    run_ids: z.array(uuid).min(1).max(2),
    settings: benchmarkSettingsSchema,
  })
  .strict()
  .refine(
    (v) => new Set(v.run_ids).size === v.run_ids.length,
    "Choose distinct runs",
  );
export const projectSessionSchema = z.string().regex(/^[a-f0-9]{32}$/);
export const reconstructSchema = z
  .object({
    input_run_id: uuid,
    options: analysisSchema,
    config: configSchema.optional(),
  })
  .strict();
export const spectralBands = [
  "fullband",
  "subharmonic",
  "fundamental",
  "harmonic",
  "ultraharmonic",
  "broadband",
  "custom",
] as const;
export const spectralBandSchema = z.enum(spectralBands);
export type SpectralBand = z.infer<typeof spectralBandSchema>;
export const spectralWindows = ["hann", "blackmanharris", "hamming"] as const;
export const spectralSettingsSchema = z
  .object({
    signal: z.enum(["raw", "processed"]).default("raw"),
    fundamental_hz: z.number().gt(0).max(20e6).nullable().default(null),
    bandwidth_hz: z.number().min(10_000).max(2_000_000).default(150_000),
    max_harmonic: z.number().int().min(2).max(10).default(5),
    broadband_low_hz: z.number().gt(0).max(50e6).nullable().default(null),
    broadband_high_hz: z.number().gt(0).max(50e6).nullable().default(null),
    window: z.enum(spectralWindows).default("hann"),
    map_band: spectralBandSchema.default("fundamental"),
    map_method: z.enum(["das", "tea"]).default("tea"),
    custom_low_hz: z.number().gt(0).max(50e6).nullable().default(null),
    custom_high_hz: z.number().gt(0).max(50e6).nullable().default(null),
  })
  .strict()
  .refine(
    (v) => (v.custom_low_hz == null) === (v.custom_high_hz == null),
    "Provide both custom_low_hz and custom_high_hz for a custom band",
  )
  .refine(
    (v) =>
      v.map_band !== "custom" ||
      (v.custom_low_hz != null &&
        v.custom_high_hz != null &&
        v.custom_low_hz < v.custom_high_hz),
    "Custom map_band requires custom_low_hz < custom_high_hz",
  )
  .refine(
    (v) =>
      v.custom_low_hz == null ||
      v.custom_high_hz == null ||
      v.custom_low_hz < v.custom_high_hz,
    "custom_low_hz must be less than custom_high_hz",
  )
  .refine(
    (v) =>
      v.broadband_low_hz == null ||
      v.broadband_high_hz == null ||
      v.broadband_low_hz < v.broadband_high_hz,
    "broadband_low_hz must be less than broadband_high_hz",
  );
export type SpectralSettings = z.infer<typeof spectralSettingsSchema>;
export const spectralDefaults: SpectralSettings = {
  signal: "raw",
  fundamental_hz: null,
  bandwidth_hz: 150_000,
  max_harmonic: 5,
  broadband_low_hz: null,
  broadband_high_hz: null,
  window: "hann",
  map_band: "fundamental",
  map_method: "tea",
  custom_low_hz: null,
  custom_high_hz: null,
};
export const spectralRequestSchema = z
  .object({
    run_id: uuid,
    settings: spectralSettingsSchema.default(spectralDefaults),
  })
  .strict();

export const pambenchSplits = [
  "dev_train",
  "dev_val",
  "local_test",
  "transfer_alt",
  "external_lab_test",
] as const;
export type PAMBenchSplit = (typeof pambenchSplits)[number];

export const pambenchMethods = ["das", "tea", "cf", "rcb", "atp"] as const;
export type PAMBenchMethod = (typeof pambenchMethods)[number];

export const pambenchInspectSchema = z
  .object({
    path: z.string().min(1).max(4096),
  })
  .strict();

export const pambenchRunRequestSchema = z
  .object({
    suite_dir: z.string().min(1).max(4096),
    splits: z
      .array(z.enum(pambenchSplits))
      .min(1)
      .max(5)
      .default(["dev_val", "local_test", "transfer_alt"]),
    methods: z
      .array(z.enum(pambenchMethods))
      .min(1)
      .max(5)
      .default(["das", "tea", "cf"]),
    max_cases: z.number().int().min(1).max(300).default(24),
    apply_usable_bandpass: z.boolean().default(true),
    verify_checksums: z.boolean().default(true),
    threshold_db: z.number().min(-60).max(-1).default(-12),
    min_separation_m: z.number().min(0.0002).max(0.02).default(0.001),
    match_tolerance_m: z.number().min(0.0002).max(0.02).default(0.002),
    rcb_subarray: z.number().int().min(2).max(64).default(16),
    rcb_radius: z.number().min(0).lt(1).default(0.1),
    rcb_loading: z.number().min(1e-8).max(0.1).default(0.001),
  })
  .strict();
export type PAMBenchRunRequest = z.infer<typeof pambenchRunRequestSchema>;

export const pambenchImportSchema = z
  .object({
    suite_dir: z.string().min(1).max(4096),
    condition_id: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9_-]+$/),
    verify_checksum: z.boolean().default(true),
    apply_bandpass_preset: z.boolean().default(true),
  })
  .strict();
export type PAMBenchImportRequest = z.infer<typeof pambenchImportSchema>;

export interface PAMBenchSuiteBrief {
  suite_name: string;
  suite_dir: string;
  n_acquisitions: number;
  split_counts: Record<string, number>;
  tier: string;
  has_hidden_gt: boolean;
  has_reference_csv: boolean;
}
export interface PAMBenchAcquisitionItem {
  condition_id: string;
  split: string;
  lab_id: string;
  n_channels: number;
  n_samples: number;
  sampling_rate_hz: number;
  nominal_sound_speed_m_s: number;
  track_eligibility: string[];
}
export interface PAMBenchSuiteDetail {
  suite_name: string;
  suite_dir: string;
  schema_version: string;
  created_utc: string;
  license: string;
  fixture_notes: string;
  lab_manifest: {
    lab_id?: string;
    tier?: string;
    hardware_summary?: string;
    notes?: string;
  };
  label_provenance_by_endpoint: Record<string, string>;
  n_acquisitions: number;
  split_counts: Record<string, number>;
  track_b_count: number;
  has_hidden_gt: boolean;
  has_reference_csv: boolean;
  reference_csv_path: string | null;
  acquisitions: PAMBenchAcquisitionItem[];
}
export interface PAMBenchInspectResult {
  identity: { id: string; version: string; status: "beta"; schema_supported: string };
  beta_notice: string;
  root_path: string;
  suites: PAMBenchSuiteBrief[];
  selected: PAMBenchSuiteDetail;
}
export interface PAMBenchMethodSummary {
  method: PAMBenchMethod;
  evaluated_cases: number;
  eucl_err_median_mm: number | null;
  eucl_err_p90_mm: number | null;
  lat_err_median_mm: number | null;
  ax_err_median_mm: number | null;
  fwhm_lat_mm: number | null;
  fwhm_ax_mm: number | null;
  recall: number | null;
  precision: number | null;
  weak_source_recall: number | null;
  null_far: number | null;
  runtime_median_ms: number | null;
}
export interface PAMBenchStratumRow {
  method: PAMBenchMethod;
  stratum: string;
  truth_count: number;
  matched_count: number;
  recall: number | null;
  eucl_err_median_mm: number | null;
  degraded: boolean;
}
export interface PAMBenchFailureMode {
  method: PAMBenchMethod;
  stratum: string;
  recall: number | null;
  eucl_err_median_mm: number | null;
  explanation: string;
}
export interface PAMBenchReferenceRow {
  split: string;
  studio_method: PAMBenchMethod;
  ref_method: string;
  studio_eucl_err_mm: number | null;
  ref_eucl_err_mm: number | null;
  delta_err_mm: number | null;
  studio_recall: number | null;
  ref_recall: number | null;
  studio_null_far: number | null;
  ref_null_far: number | null;
}
export interface PAMBenchCaseRow {
  condition_id: string;
  split: string;
  stratum: string;
  n_sources: number;
  snr_db: number | null;
  dropout_fraction: number | null;
  clipped_fraction: number | null;
  c_nom_m_s: number | null;
  c_true_m_s: number | null;
  active_channels: number;
  total_channels: number;
  checksum_ok: boolean;
  methods: Partial<
    Record<
      PAMBenchMethod,
      {
        status: string;
        matched?: number;
        total_sources?: number;
        recall?: number | null;
        error_mm?: number | null;
        fwhm_lat_mm?: number | null;
        fwhm_ax_mm?: number | null;
        peak_to_median_db?: number | null;
        false_alarm?: boolean;
        reason?: string;
      }
    >
  >;
}
export interface PAMBenchReport {
  identity: { id: string; version: string; status: "beta"; schema_supported: string };
  beta_notice: string;
  suite_name: string;
  suite_dir: string;
  tier: string;
  label_provenance: Record<string, string>;
  n_cases_evaluated: number;
  verified_checksums: number;
  total_runtime_ms: number;
  method_summary: PAMBenchMethodSummary[];
  stratum_breakdown: PAMBenchStratumRow[];
  failure_modes: PAMBenchFailureMode[];
  error_curves: Partial<Record<PAMBenchMethod, { error_mm: number; cdf: number }[]>>;
  separation_points: Partial<
    Record<
      PAMBenchMethod,
      { separation_mm: number; axis: string; recall: number; error_mm: number }[]
    >
  >;
  reference_comparison: PAMBenchReferenceRow[];
  cases: PAMBenchCaseRow[];
}
export interface SpectralBandSummary {
  band: SpectralBand;
  label: string;
  intervals_hz: [number, number][];
  bin_count: number;
  power: number;
  share_pct: number;
  relative_db: number | null;
  nyquist_valid: boolean;
  resolved_orders: number[];
  aliased_orders: number[];
}
export interface SpectralIndices {
  fundamental_to_broadband_db: number | null;
  harmonic_to_fundamental_db: number | null;
  ultraharmonic_to_fundamental_db: number | null;
  subharmonic_to_fundamental_db: number | null;
  broadband_to_total_pct: number;
}
export interface SpectralMapSummary {
  band: SpectralBand;
  method: "das" | "tea";
  grid_n: number;
  x_min_m: number;
  x_max_m: number;
  z_min_m: number;
  z_max_m: number;
  peak_x_m: number | null;
  peak_z_m: number | null;
  localization_error_m: number | null;
  map_peak_linear: number;
  receive_model: string;
  runtime_ms: number;
  warnings: string[];
}
export interface SpectralReport {
  id: string;
  version: string;
  run_id: string;
  signal: "raw" | "processed";
  settings: SpectralSettings;
  descriptive_note: string;
  sampling_hz: number;
  nyquist_hz: number;
  fundamental_hz: number;
  frequency_resolution_hz: number;
  active_channels: number;
  total_power: number;
  peak_frequency_hz: number | null;
  noise_floor_psd_db: number | null;
  indices: SpectralIndices;
  bands: SpectralBandSummary[];
  spectrum: {
    frequency_hz: number[];
    psd_db: number[];
    psd_linear_peak: number[];
  };
  map_summary: SpectralMapSummary;
  warnings: string[];
}
export interface MethodInfo {
  method_id: string;
  method_version: string;
  status: string;
  quantity: string;
  unit: string;
  definition: string;
  reference?: string;
}
export const methodLabels: Record<Method, string> = {
  das: "Passive DAS",
  tea: "TEA",
  cf: "CF-DAS",
  rcb: "RCB",
  atp: "ATP",
  sparse: "Sparse L1",
};
export interface Job {
  study_id?: string;
  status: string;
  progress: number;
  run_id: string | null;
  error: string | null;
  stage?: string;
}
export interface RunSummary {
  id: string;
  created: string;
  status: string;
  parent: string | null;
  error: string | null;
}
export interface Metrics {
  peak_x_m: number;
  peak_z_m: number;
  localization_error_m: number;
  lateral_fwhm_m: number | null;
  axial_fwhm_m: number | null;
  background_peak_ratio: number | null;
  metric_note: string;
}
export interface Run extends RunSummary {
  config: Config;
  warnings: string[];
  metrics: {
    methods: Partial<Record<Method, Metrics>>;
    runtime_ms: number;
    rf_bytes: number;
    map_bytes: number;
    rf_rms?: number;
    rf_peak?: number;
    diagnostics?: Record<string, unknown>;
  } | null;
  provenance: Record<string, unknown>;
  methods: Partial<Record<Method, MethodInfo>>;
}
export interface ProjectInfo {
  session_id: string;
  project_id: string;
  name: string;
  schema_version: string;
  draft: Config;
  runs: RunSummary[];
}
export interface BinaryArray {
  shape: number[];
  buffer: ArrayBuffer;
}
export interface ExportResult {
  zip_path: string;
  folder_path: string;
  sha256: string;
  raw_included: boolean;
}
export interface BenchmarkMetrics
  extends Omit<Metrics, "peak_x_m" | "peak_z_m" | "localization_error_m"> {
  peak_x_m: number | null;
  peak_z_m: number | null;
  localization_error_m: number | null;
  roi_concentration: number | null;
  background_peak_db: number | null;
  contrast_db: number | null;
  cnr: number | null;
  gcnr: number | null;
  normalized_entropy: number | null;
  half_power_area_m2: number | null;
  half_power_boundary: boolean | null;
  target_pixels: number;
  background_pixels: number;
  warnings: string[];
  map_sha256: string;
  detections?: PeakEvaluation;
  detected_peaks?: number;
  matched_sources?: number;
  missed_sources?: number;
  false_positive_peaks?: number;
  detection_precision?: number | null;
  detection_recall?: number | null;
  detection_f1?: number | null;
  matched_mean_error_m?: number | null;
  matched_rmse_m?: number | null;
}
export interface DetectedPeak {
  index: number;
  x_m: number;
  z_m: number;
  row: number;
  column: number;
  linear_value: number;
  relative_db: number;
  boundary: boolean;
  source_index: number | null;
  error_m: number | null;
}
export interface PeakTruth {
  source_index: number;
  x_m: number;
  z_m: number;
  in_view: boolean;
  peak_index: number | null;
  error_m: number | null;
  status: "matched" | "missed" | "outside_map";
}
export interface PeakEvaluation {
  id: string;
  version: string;
  settings: PeakSettings;
  peaks: DetectedPeak[];
  truth: PeakTruth[];
  scores: Record<string, number | null>;
  diagnostics: {
    regional_maxima: number;
    separation_suppressed: number;
    limit_reached: boolean;
  };
  notes: string[];
}
export interface BenchmarkReport {
  id: string;
  version: string;
  run_id: string;
  settings: BenchmarkSettings;
  methods: Partial<Record<Method, BenchmarkMetrics>>;
  fingerprints: Record<string, string>;
  definitions: Record<string, string>;
  runtime_ms: number | null;
  runtime_scope: string;
  rf_bytes: number | null;
  map_bytes: number | null;
  grid_spacing_m: number[];
  reference: string;
  notes: string[];
}
export interface BenchmarkComparison {
  matched: boolean;
  differences: string[];
  label: string;
  details: { field: string; current: unknown; reference: unknown }[];
  detail_count: number;
  deltas: Partial<Record<Method, Record<string, number | null>>>;
  delta_convention: string;
}
export interface BenchmarkEvaluation {
  reports: BenchmarkReport[];
  comparison: BenchmarkComparison | null;
}
export interface CTAsset {
  asset_id: string;
  rows: number;
  columns: number;
  spacing_x_m: number;
  spacing_z_m: number;
  source: Record<string, unknown>;
}
export interface CTTemplate {
  asset: CTAsset;
  workflow: import("./workflow").Workflow;
  config: Config;
  options: Analysis;
}
export interface DesktopAPI {
  exportReport: (
    id: string,
    scope: "run" | "study",
    settings?: BenchmarkSettings,
  ) => Promise<{ path: string; context_path: string; sha256: string } | null>;
  saveVideo: (
    id: string,
    data: Uint8Array,
    metadata: VideoMetadata,
  ) => Promise<{ path: string; sha256: string } | null>;
  exportStudy: (
    id: string,
    format: "csv" | "json",
  ) => Promise<{ path: string } | null>;
  exportBenchmark: (
    runIds: string[],
    settings: BenchmarkSettings,
    format: "csv" | "json",
  ) => Promise<{ path: string } | null>;
  spectralMap: (
    runId: string,
    settings?: Partial<SpectralSettings>,
  ) => Promise<BinaryArray>;
  exportSpectral: (
    runId: string,
    settings: Partial<SpectralSettings>,
    format: "csv" | "json",
  ) => Promise<{ path: string } | null>;
  browsePAMBench: () => Promise<PAMBenchInspectResult | null>;
  inspectPAMBench: (dirPath: string) => Promise<PAMBenchInspectResult>;
  runPAMBench: (req: Partial<PAMBenchRunRequest> & { suite_dir: string }) => Promise<PAMBenchReport>;
  importPAMBenchCase: (req: PAMBenchImportRequest) => Promise<Run>;
  exportPAMBench: (
    req: Partial<PAMBenchRunRequest> & { suite_dir: string },
    format: "csv" | "json",
  ) => Promise<{ path: string } | null>;
  importCT: () => Promise<CTTemplate | null>;
  ctArray: (config: Config) => Promise<BinaryArray>;
  request: (action: Action, payload?: unknown) => Promise<unknown>;
  array: (
    runId: string,
    kind: ArrayKind,
    channel?: number,
  ) => Promise<BinaryArray>;
  project: (create: boolean, name?: string) => Promise<ProjectInfo | null>;
  exportBundle: (
    runId: string,
    includeRaw: boolean,
  ) => Promise<ExportResult | null>;
  importBundle: () => Promise<Run | null>;
  exportRF: (
    runId: string,
    kind: "csv" | "h5",
    channel: number,
    signal?: "raw" | "processed",
  ) => Promise<{ path: string } | null>;
}
export interface VideoMetadata {
  mode: "bubble" | "pipeline";
  source_index: number;
  fps: number;
  duration_s: number;
  width: number;
  height: number;
  mime: string;
  method: Method;
  physical_time_range_s: [number, number];
}
export function mm(value: number): number {
  return value / 1000;
}
export function stableJSON(value: unknown): string {
  const normalize = (item: unknown): unknown =>
    Array.isArray(item)
      ? item.map(normalize)
      : item !== null && typeof item === "object"
        ? Object.fromEntries(
            Object.entries(item)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, val]) => [key, normalize(val)]),
          )
        : item;
  return JSON.stringify(normalize(value));
}
export function microseconds(value: number): number {
  return value / 1e6;
}
export function relativeDB(value: number, max: number, floor = -40): number {
  return max > 0
    ? Math.max(floor, 10 * Math.log10(Math.max(value / max, 1e-30)))
    : floor;
}
