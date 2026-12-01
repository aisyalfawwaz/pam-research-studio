"""Receive-array geometry, flattened in explicit array/element channel order."""

import numpy as np


def receivers(cfg):
    positions = nominal_receivers(cfg)
    if cfg.receiver_offsets_m:
        positions[:, [0, 2]] += np.asarray(cfg.receiver_offsets_m)
    return positions


def irregular_aperture(cfg, active_positions):
    """Spatial smoothing requires an evenly spaced, ordered single aperture."""
    delta = np.diff(active_positions, axis=0)
    return bool(cfg.arrays and len(cfg.arrays) > 1) or not np.allclose(
        delta, delta[0], rtol=1e-6, atol=1e-10
    )


def nominal_receivers(cfg):
    if not cfg.arrays:
        positions = np.zeros((cfg.channels, 3), dtype=np.float64)
        positions[:, 0] = (np.arange(cfg.channels) - (cfg.channels - 1) / 2) * cfg.pitch_m
        return positions
    result = []
    for array in cfg.arrays:
        u = (np.arange(array.elements) - (array.elements - 1) / 2) * array.pitch_m
        v = np.zeros_like(u)
        if array.shape == "custom":
            u, v = np.asarray(array.element_xz_m).T
        elif array.radius_m is not None:
            angle = u / array.radius_m
            u = array.radius_m * np.sin(angle)
            sign = 1 if array.shape == "concave" else -1
            v = sign * 2 * array.radius_m * np.sin(angle / 2) ** 2
        theta = np.deg2rad(array.angle_deg)
        result.append(
            np.column_stack(
                [
                    array.x_m + u * np.cos(theta) - v * np.sin(theta),
                    np.zeros(array.elements),
                    array.z_m + u * np.sin(theta) + v * np.cos(theta),
                ]
            )
        )
    return np.concatenate(result)
