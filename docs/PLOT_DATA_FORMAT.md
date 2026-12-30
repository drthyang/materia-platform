# Plot Data Format

**Export ▾ → Plot data (.json)** on the powder page writes one JSON file with
everything a plotting program needs to redraw the fit: the curves, the fit
range, the agreement factors, and each phase's reflections with their indices.
MATERIA draws no publication figure itself. This file is what a separate
plotter reads.

- The file holds the fit as it stands on the page when you export, refined or
  not.
- Every position is in the data's own unit (2θ, TOF, d or Q), whatever the
  plot's axis is switched to. Each point and each reflection also carries its
  d-spacing, so a reader can plot against d or Q = 2π/d.
- Tables are columnar: one array per column, all of one length. In the file,
  each array is on one line.
- A value that is not a number is `null`.

The authoritative schema is the `PowderPlotData` type in
[`src/core/export/plotData.ts`](../src/core/export/plotData.ts).

## Shape

```jsonc
{
  "format": "materia-plot-data",
  "formatVersion": 1,
  "generator": "MATERIA 0.5.1",
  "technique": "powder",
  "title": "Mn3Ga",                     // the primary phase's name
  "data": {
    "name": "mn3ga.xye",                // the data file
    "radiation": "neutron",             // "neutron" | "xray" | "neutron-tof"
    "wavelength": 1.54,                 // Å; absent for time of flight
    "points": 500,
    "sigma": "file"                     // or "counting statistics", see below
  },
  "axis": { "unit": "twoTheta", "label": "2θ (°)" },
  "fitRange": {
    "min": 30, "max": 80,               // in axis.unit
    "narrowed": true,                   // false: the fit takes the whole pattern
    "dMin": 1.1979, "dMax": 2.9751,     // the same range in d (Å)
    "points": 232                       // points the fit counts
  },
  "agreement": { "wR": 5.43, "rExp": 3.12, "gof": 1.74 },
  "pattern": {
    "x": [12, 12.216, …],
    "d": [7.3664, 7.2367, …],
    "yObs": [18.2, 17.9, …],
    "sigma": [4.27, 4.23, …],
    "yCalc": [17.38, 17.41, …],
    "background": [17.38, 17.41, …],
    "difference": [0.82, 0.49, …],
    "inFit": [false, false, …]
  },
  "phases": [
    {
      "id": "mn3ga",
      "name": "Mn3Ga",
      "kind": "nuclear",                // or "magnetic"
      "color": "#0f8a8a",
      "spaceGroup": "P 63/m m c",
      "cell": { "a": 5.42215, "b": 5.42215, "c": 4.375658, "alpha": 90, "beta": 90, "gamma": 120 },
      "reflections": {
        "h": [1, 1, 2, …],
        "k": [0, 0, -1, …],
        "l": [0, 1, 0, …],
        "d": [4.6957, 3.2011, 2.7111, …],
        "x": [18.883, 27.848, 33.014, …],
        "iCalc": [4622010, 4639480, 4200180, …],
        "iObs": [4603200, 4651900, 4188700, …]
      }
    }
  ]
}
```

## Fields

| Key | Meaning |
| --- | --- |
| `format`, `formatVersion` | `"materia-plot-data"` and the version below. Check both before reading. |
| `generator` | The program and version that wrote the file. |
| `data.sigma` | `"file"`: `pattern.sigma` is the data file's. `"counting statistics"`: the file gave none, and `pattern.sigma` is √y_obs (1 where y_obs ≤ 0), which is what the fit weights with. |
| `data.wavelength2`, `data.ratio2` | Kα₂ of a lab tube: its wavelength (Å) and its intensity relative to Kα₁. Present only then. |
| `axis.unit` | `"twoTheta"` (°), `"tof"` (µs), `"dSpacing"` (Å) or `"q"` (Å⁻¹). The unit of `pattern.x`, of `fitRange.min` and `max`, and of every reflection's `x`. |
| `fitRange` | The range the fit takes. `dMin` and `dMax` are absent where the axis does not convert to d (TOF data with no calibration). |
| `agreement` | wR and R_exp in percent, and the goodness of fit, as the page shows them for these curves. `null` where the page shows none: R_exp exists only after a refinement. |
| `pattern.d` | d-spacing of every point (Å) at the refined zero and calibration. Absent where the axis does not convert. |
| `pattern.background` | The background alone. `yCalc` includes it. |
| `pattern.difference` | `yObs − yCalc`. |
| `pattern.inFit` | `true` for the points the fit counts: inside the fit range and not masked. Use it to shade or leave out the rest. |
| `phases[].kind` | `"nuclear"` for a crystallographic phase. `"magnetic"` for the magnetic reflections of the primary phase, which have no `spaceGroup` or `cell` of their own and can have fractional indices (G ± k). |
| `phases[].color` | The colour of the phase's tick row on the page. |
| `phases[].cell` | The refined cell (Å, degrees). |
| `reflections.x` | The reflection's position on the data's axis, where the page draws its tick. |
| `reflections.iCalc` | The reflection's calculated intensity on the pattern: its peak's part of `yCalc`, summed over the points. Over all reflections it adds up to the sum of `yCalc − background`, less what the `null` ones leave out and, on constant-wavelength data, the part of `yCalc` that comes from reflections just outside the data: their peaks reach in, and they are not listed. `null` if the reflection is outside the data, if more than half its peak is left out of the fit, or if it is negligible (under 10⁻⁶ of the phase's strongest line; under 10⁻⁴ for a magnetic one). |
| `reflections.iObs` | The observed counterpart: `yObs − background` shared out among the calculated peaks (Rietveld's decomposition), summed over the points of the fit and scaled to the whole peak. It follows the model where peaks overlap. |

The reflections are one per powder line: a line's symmetry equivalents are
listed once, under one representative index.

`iCalc` is there to choose which reflections to label. To label the strong
lines of a phase, keep those above a fraction of the phase's largest `iCalc`.

## Reading it

Python:

```python
import json
import numpy as np

with open("mn3ga_plot.json", encoding="utf-8") as f:
    fit = json.load(f)

p = {k: np.array(v, dtype=float) for k, v in fit["pattern"].items() if k != "inFit"}
in_fit = np.array(fit["pattern"]["inFit"])
for phase in fit["phases"]:
    r = phase["reflections"]
    print(phase["name"], len(r["h"]), "reflections")
```

`np.array(..., dtype=float)` turns a `null` into `nan`.

## Versions

`formatVersion` is raised when a reader of the previous version would misread
the file: a key renamed or removed, or a unit changed. A new key does not raise
it, so a reader should ignore keys it does not know.

| Version | Change |
| --- | --- |
| 1 | First version: powder. |
