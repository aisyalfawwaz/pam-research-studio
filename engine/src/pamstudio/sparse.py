"""Experimental single-frequency, nonnegative sparse passive imaging."""

import numpy as np

from .travel import ct_delays


def nonnegative_l1(operator, target, fraction, iterations, check_cancel, progress):
    """Solve a column-normalized least squares problem with an L1 penalty."""
    adjoint = np.ascontiguousarray(operator.T)
    correlation = adjoint @ target
    peak = float(correlation.max())
    if peak <= 0:
        raise ValueError("Sparse PAM found no positive fit at the configured carrier")
    penalty = fraction * peak
    # The spectral norm of A A^T gives the scale of the gradient. Guard the
    # power-iteration estimate with a majorization test on every accepted step.
    vector = target.copy()
    for _ in range(8):
        vector = operator @ (adjoint @ vector)
        vector /= max(np.linalg.norm(vector), 1e-12)
    lipschitz = max(1.0, float(np.linalg.norm(adjoint @ vector) ** 2))
    solution = np.zeros(operator.shape[1], dtype=operator.dtype)
    extrapolated = solution
    momentum = 1.0
    relative_step = 1.0
    restarted = False
    for step in range(1, iterations + 1):
        check_cancel()
        gradient = adjoint @ (operator @ extrapolated - target)
        while True:
            candidate = np.maximum(extrapolated - (gradient + penalty) / lipschitz, 0)
            displacement = candidate - extrapolated
            projected = operator @ displacement
            if projected @ projected <= (lipschitz * 1.00001) * (displacement @ displacement):
                break
            lipschitz *= 2
        change = candidate - solution
        relative_step = float(np.linalg.norm(change) / max(np.linalg.norm(candidate), 1e-12))
        restarted = bool((extrapolated - candidate) @ change > 0)
        following = (1 + np.sqrt(1 + 4 * momentum**2)) / 2
        extrapolated = candidate if restarted else candidate + (momentum - 1) / following * change
        momentum = 1.0 if restarted else following
        solution = candidate
        progress(step / iterations)
        if step >= 10 and relative_step < 1e-5:
            break
    residual = operator @ solution - target
    gradient = adjoint @ residual + penalty
    kkt = np.where(solution > 0, np.abs(gradient), np.maximum(-gradient, 0))
    return solution, {
        "iterations": step,
        "relative_residual": float(np.linalg.norm(residual)),
        "normalized_kkt_residual": float(kkt.max() / peak),
        "lambda_normalized": penalty,
    }


def sparse_map(rf, points, positions, cfg, options, medium, check_cancel, progress):
    # Retain a deterministic spread of baselines in the active aperture.
    left, right = np.triu_indices(len(positions), k=1)
    subset = np.linspace(0, len(left) - 1, min(len(left), 256), dtype=int)
    unique, pairs = np.unique(np.stack([left[subset], right[subset]]), return_inverse=True)
    left, right = pairs.reshape(2, -1)
    sensors = positions[unique]
    aperture = np.linalg.norm(np.ptp(sensors, axis=0))
    window_size = min(
        len(rf),
        max(
            128,
            int(np.ceil(8 * cfg.sampling_hz / cfg.frequency_hz)),
            int(np.ceil(4 * aperture * cfg.sampling_hz / cfg.sound_speed_m_s)),
            len(rf) // 8,
        ),
    )
    # Evaluate one exact-frequency DFT coefficient per Hann window. Absolute
    # capture time is a common phase and cancels from channel cross spectra.
    taper = np.hanning(window_size)
    kernel = (
        taper
        * np.exp(-2j * np.pi * cfg.frequency_hz * np.arange(window_size) / cfg.sampling_hz)
        / taper.sum()
    )
    starts = np.arange(0, len(rf) - window_size + 1, window_size // 2)
    starts = np.unique(np.append(starts, len(rf) - window_size))
    cross = np.zeros(len(left), dtype=np.complex128)
    for start in starts:
        check_cancel()
        spectral = kernel @ rf[start : start + window_size, unique]
        cross += spectral[left] * spectral[right].conj()
    cross /= len(starts)
    target = np.concatenate([cross.real, cross.imag]).astype(np.float32)
    scale = float(np.linalg.norm(target.astype(np.float64)))
    if not np.isfinite(scale) or scale <= np.finfo(np.float32).tiny:
        raise ValueError("Sparse PAM requires a nonzero receive cross spectrum")
    target = (target / scale).astype(np.float32)

    dictionary = np.empty((len(target), len(points)), dtype=np.float32)
    for start in range(0, len(points), 96):
        check_cancel()
        block = points[start : start + 96]
        distance = np.linalg.norm(block[:, None, :] - sensors[None, :, :], axis=2)
        if options.receive_model == "ct_slowness":
            delay = ct_delays(block, sensors, cfg, medium, options.ray_step_m, check_cancel)
        else:
            delay = distance / cfg.sound_speed_m_s
        cross_steering = np.exp(-2j * np.pi * cfg.frequency_hz * (delay[:, left] - delay[:, right]))
        if cfg.spreading:
            distance = np.maximum(distance, 1e-6)
            cross_steering *= 0.03**2 / (distance[:, left] * distance[:, right])
        where = slice(start, start + len(block))
        dictionary[: len(left), where] = cross_steering.real.T
        dictionary[len(left) :, where] = cross_steering.imag.T
        progress(0.25 * (start + len(block)) / len(points))
    norms = np.linalg.norm(dictionary, axis=0)
    dictionary /= norms
    power, diagnostics = nonnegative_l1(
        dictionary,
        target,
        options.sparse_penalty,
        options.sparse_iterations,
        check_cancel,
        lambda value: progress(0.25 + 0.75 * value),
    )
    progress(1.0)
    return power.astype(np.float64) * scale / norms, {
        **diagnostics,
        "frequency_hz": cfg.frequency_hz,
        "snapshot_count": len(starts),
        "snapshot_samples": window_size,
        "pair_count": len(left),
        "sampled_channels": len(unique),
        "penalty_fraction": options.sparse_penalty,
        "window": "Hann, full RF capture, half-overlap plus final window",
    }
