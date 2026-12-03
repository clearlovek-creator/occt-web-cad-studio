"""Run the pinned hfem3d standalone JSON + ASCII input on a local Python."""

import argparse
import gc
import json
import math
import sys
from pathlib import Path


def requires_boundary_rebuild(spec):
    return (
        any(boundary["type"] in {"lumped_rlc", "finite_conductivity"} for boundary in spec.get("boundaries", []))
        or any(
            not body.get("solve_inside", True)
            and not (body.get("is_pec", False) or body.get("material", "").lower() == "pec")
            and spec["materials"].get(body.get("material"), {}).get("conductivity", 0) > 0
            for body in spec.get("bodies", [])
        )
    )


def line_sign(np, port, modes, line):
    """TEM voltage along the line is phi(start) - phi(end)."""
    if port.num_modes != 1 or len(modes.modes) != 1 or modes.modes[0].kind != "tem":
        raise ValueError(f"{port.name}: integration lines currently require a single TEM mode.")
    points = np.asarray([line["start_mm"], line["end_mm"]], dtype=float) * 0.001
    if points.shape != (2, 3) or not np.isfinite(points).all():
        raise ValueError(f"{port.name}: invalid integration-line coordinates.")
    tol = max(float(np.ptp(modes.xy, axis=0).max()) * 1e-9, 1e-12)
    if np.max(np.abs(points[:, port.axis] - port.plane)) > tol or np.linalg.norm(points[1] - points[0]) <= tol:
        raise ValueError(f"{port.name}: integration line must lie in the port plane and have nonzero length.")
    xy = np.delete(points, port.axis, axis=1)
    a, b, c = np.moveaxis(modes.xy[modes.tri], 1, 0)
    u, v = b - a, c - a
    cross = lambda x, y: x[..., 0] * y[..., 1] - x[..., 1] * y[..., 0]
    denominator = cross(u, v)
    if np.any(denominator == 0):
        raise ValueError(f"{port.name}: degenerate port triangles.")
    bary = []
    for endpoint in xy:
        p = endpoint - a
        q, r = cross(p, v) / denominator, cross(u, p) / denominator
        bary.append(np.stack([1 - q - r, q, r], axis=1))
    epsilon = 1e-8
    first, last = bary
    delta = last - first
    with np.errstate(divide="ignore", invalid="ignore"):
        cut = (-epsilon - first) / delta
    lo = np.maximum(0, np.max(np.where(delta > 0, cut, -np.inf), axis=1))
    hi = np.minimum(1, np.min(np.where(delta < 0, cut, np.inf), axis=1))
    keep = (lo <= hi) & ~np.any((delta == 0) & (first < -epsilon), axis=1)
    reach = 0.0
    for left, right in sorted(zip(lo[keep], hi[keep])):
        if left > reach + epsilon:
            break
        reach = max(reach, right)
    if reach < 1 - epsilon:
        raise ValueError(f"{port.name}: integration line leaves the meshed port face.")
    voltage = []
    for weights in bary:
        hit = np.flatnonzero(np.min(weights, axis=1) >= -epsilon)
        if not hit.size:
            raise ValueError(f"{port.name}: integration-line endpoint is outside the port face.")
        i = hit[0]
        voltage.append(float(weights[i] @ modes.modes[0].phi[modes.tri[i]]))
    difference = voltage[0] - voltage[1]
    if abs(difference) <= 1e-8:
        raise ValueError(f"{port.name}: integration line does not define a nonzero TEM voltage.")
    return 1 if difference > 0 else -1


def mode_signs(hfem3d, np, region, frequency, lines):
    if not lines:
        return None
    names = {port.name for port in region.ports}
    if set(lines) - names:
        raise ValueError("Integration line refers to an unknown wave port.")
    signs = []
    for port in region.ports:
        modes = hfem3d.solve_port_modes(region, port, frequency, max_modes=port.num_modes)
        signs.extend([line_sign(np, port, modes, lines[port.name])] if port.name in lines else [1] * len(modes.modes))
    return np.asarray(signs)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("spec", type=Path, help="Extracted spec.json, beside the .hfmesh file")
    parser.add_argument("--validate-only", action="store_true", help="Build and verify the solver region without solving")
    parser.add_argument("--sweep-linear", nargs=3, metavar=("START_HZ", "STOP_HZ", "POINTS"), help="Override the embedded sweep with a linear Hz range")
    parser.add_argument("--progress", action="store_true", help="Write completed point events to stderr")
    parser.add_argument("--verbose", action="store_true", help="Emit solver progress lines (adaptive passes) to stderr")
    args = parser.parse_args()

    import hfem3d
    from hfem3d import core
    import numpy as np

    spec = json.loads(args.spec.read_text(encoding="utf-8"))
    if hfem3d.__version__ != "0.3.0":
        parser.error("This adapter is verified with hfem3d 0.3.0 (commit a70b990).")
    adaptive = bool(spec.get("analysis", {}).get("adaptive"))
    if adaptive:
        frequencies = spec["analysis"].get("frequencies_hz", [spec["frequency_hz"]])
        if args.sweep_linear:
            parser.error("Adaptive runs use the embedded sweep; --sweep-linear is not supported.")
    else:
        frequencies = spec.get("sweep", {}).get("frequencies_hz", [spec["frequency_hz"]])
        if args.sweep_linear:
            try:
                start, stop, points = float(args.sweep_linear[0]), float(args.sweep_linear[1]), int(args.sweep_linear[2])
                if not (0 < start < stop and math.isfinite(stop) and 2 <= points <= 201):
                    raise ValueError()
                frequencies = np.linspace(start, stop, points).tolist()
            except ValueError:
                parser.error("Sweep requires 0 < START_HZ < STOP_HZ and 2 to 201 points.")
    if (
        not isinstance(frequencies, list) or not 1 <= len(frequencies) <= 201
        or any(not isinstance(f, (int, float)) or isinstance(f, bool) or not math.isfinite(f) or f <= 0 for f in frequencies)
        or any(b <= a for a, b in zip(frequencies, frequencies[1:]))
    ):
        parser.error("Frequencies must be finite, positive and strictly increasing (at most 201).")
    region = hfem3d.build_region_from_json(args.spec, frequency_hz=frequencies[0])
    raw_lines = spec.get("wave_port_integration_lines", [])
    lines = {line["port"]: line for line in raw_lines}
    if len(lines) != len(raw_lines):
        raise ValueError("Wave-port integration lines must not repeat a port.")
    result = {
        "solver": "hfem3d",
        "solver_version": hfem3d.__version__,
        "frequency_hz": frequencies[0],
        "nodes": len(region.points),
        "tetrahedra": len(region.tets),
        "ports": [port.name for port in region.ports] + [port.name for port in region.lumped_ports],
    }
    if lines:
        result["wave_port_integration_lines"] = raw_lines
    if args.validate_only:
        rebuild = requires_boundary_rebuild(spec)
        for index, frequency in enumerate(frequencies):
            if index and rebuild:
                region = hfem3d.build_region_from_json(args.spec, frequency_hz=frequency)
            if lines:
                mode_signs(hfem3d, np, region, frequency, lines)
    if not args.validate_only:
        far_only = bool(spec.get("far_field")) and not region.ports and not region.lumped_ports
        if not region.ports and not region.lumped_ports and not far_only:
            parser.error("Computing S parameters requires at least one port. Use --validate-only to inspect a passive region.")
        if not far_only and adaptive:
            # Verbose solver lines must go to stderr: stdout is the JSON result
            # channel consumed verbatim by the gateway.
            if args.verbose:
                _real_stdout, sys.stdout = sys.stdout, sys.stderr
                try:
                    freqs, matrix = hfem3d.solve_from_json(args.spec, verbose=True)
                finally:
                    sys.stdout = _real_stdout
            else:
                freqs, matrix = hfem3d.solve_from_json(args.spec)
            matrix = np.asarray(matrix)
            if matrix.ndim != 3 or matrix.shape[1] != matrix.shape[2] or not matrix.size or not np.isfinite(matrix).all():
                raise ValueError("The adaptive solver did not produce a finite scattering tensor.")
            if len(freqs) == 1:
                matrix = matrix[0]
            else:
                result["frequencies_hz"] = np.asarray(freqs).tolist()
                result["sweep_method"] = "adaptive"
        else:
            matrix = None
            if not far_only:
                has_lumped = any(p.get("type") == "lumped" for p in spec.get("ports", []))
                has_floquet = any(p.get("type") == "floquet" for p in spec.get("ports", []))
                rebuild = requires_boundary_rebuild(spec)
                matrices = []
                # Same lossless volume-matrix reuse as upstream sweep_sparams_p1_multi.
                cached = not has_lumped and not has_floquet and len(frequencies) > 1 and not rebuild and core._material_is_freq_independent(region)
                if cached:
                    stiffness, mass, _, space = core.assemble_volume_p1(region, frequencies[0])
                for index, frequency in enumerate(frequencies):
                    if index and rebuild:
                        # JSON ingestion stores the evaluated RLC / surface impedance on the region.
                        region = hfem3d.build_region_from_json(args.spec, frequency_hz=frequency)
                    if has_lumped:
                        matrix = np.asarray(hfem3d.solve_lumped_p1(region, frequency))
                    elif has_floquet:
                        matrix = np.asarray(hfem3d.solve_floquet_p1(region, frequency))
                    else:
                        signs = mode_signs(hfem3d, np, region, frequency, lines)
                        if cached:
                            k0 = 2 * math.pi * frequency / core.C0
                            matrix = np.asarray(core._solve_sparams_p1_multi_preassembled(
                                region, frequency, space, stiffness, mass, k0))
                        else:
                            matrix = np.asarray(hfem3d.solve_sparams_p1_multi(region, frequency))
                        if signs is not None:
                            if len(signs) != matrix.shape[0]:
                                raise ValueError("Integration-line signs do not match the scattering channels.")
                            matrix = signs[:, None] * matrix * signs[None, :]
                    if matrix.ndim != 2 or matrix.shape[0] != matrix.shape[1] or not matrix.size or not np.isfinite(matrix).all():
                        raise ValueError("The solver did not produce a finite square S matrix.")
                    if matrices and matrix.shape != matrices[0].shape:
                        raise ValueError("The number of active modal channels changed across the sweep.")
                    matrices.append(matrix)
                    gc.collect()
                    if args.progress:
                        print("HFEM3D_PROGRESS " + str(index + 1), file=sys.stderr, flush=True)
                if len(matrices) == 1:
                    matrix = matrices[0]
                else:
                    matrix = np.stack(matrices)
                    result["frequencies_hz"] = frequencies
                    result["sweep_method"] = "discrete"
        if matrix is not None:
            result["s_real"] = matrix.real.tolist()
            result["s_imag"] = matrix.imag.tolist()
            result["s_magnitude"] = np.abs(matrix).tolist()

        # --- Far-field post-processing (radiation problem) ---
        far = spec.get("far_field")
        if far:
            ffar = frequencies[0]
            if not len(region.radiation_faces):
                raise ValueError("远场求解需要辐射（开放）边界。")
            theta_axis = np.linspace(far["theta_start_deg"], far["theta_stop_deg"], int(far["theta_points"]))
            phi_axis = np.linspace(far["phi_start_deg"], far["phi_stop_deg"], int(far["phi_points"]))
            # Full 2-D pattern: every (theta, phi) pair is one observation direction.
            theta, phi = np.meshgrid(theta_axis, phi_axis, indexing="ij")
            theta = theta.ravel(); phi = phi.ravel()
            kind = far["kind"]
            if kind == "rcs":
                # RCS uses the scattered field of a plane-wave excitation. The
                # incident direction/polarization come from analysis.incident.
                incident = spec.get("analysis", {}).get("incident")
                if not incident:
                    raise ValueError("RCS 需要在求解设置中配置平面波入射（incident）。")
                reg = hfem3d.build_region_from_json(args.spec, frequency_hz=ffar)
                e_scat = hfem3d.solve_incident_p1(reg, ffar, hfem3d.IncidentWave(
                    np.asarray(incident["direction"], dtype=float),
                    np.asarray(incident["polarization"], dtype=float),
                    1.0))
                data = hfem3d.rcs(reg, e_scat, ffar, theta, phi, einc=float(far.get("einc_v_per_m", 1.0)))
                result["far_field_kind"] = "rcs"
                result["far_field_theta_axis_deg"] = theta_axis.tolist()
                result["far_field_phi_axis_deg"] = phi_axis.tolist()
                result["far_field_rcs_dbsm"] = data.reshape(len(theta_axis), len(phi_axis)).tolist()
            else:
                captured = {}
                def receiver(space, exc, full):
                    if "field" not in captured:
                        captured["field"] = np.asarray(full, dtype=complex).copy()
                # Re-solve the port-driven problem once to obtain the total field.
                reg = hfem3d.build_region_from_json(args.spec, frequency_hz=ffar)
                hfem3d.solve_ports_p1(reg, ffar, radiation_order=1, _field_receiver=receiver)
                if "field" not in captured:
                    raise ValueError("未能捕获端口激励场。")
                e_field = captured["field"]
                if kind == "gain":
                    data = hfem3d.far_field_gain(reg, e_field, ffar, theta, phi,
                                                 pin=float(far.get("input_power_w", 1.0)))
                    result["far_field_kind"] = "gain"
                    result["far_field_gain_dbi"] = data.reshape(len(theta_axis), len(phi_axis)).tolist()
                else:
                    ff = hfem3d.far_field(reg, e_field, ffar, theta, phi)
                    result["far_field_kind"] = "far_field"
                    result["far_field_re"] = ff.real.reshape(len(theta_axis), len(phi_axis)).tolist()
                    result["far_field_imag"] = ff.imag.reshape(len(theta_axis), len(phi_axis)).tolist()
                result["far_field_theta_axis_deg"] = theta_axis.tolist()
                result["far_field_phi_axis_deg"] = phi_axis.tolist()
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
