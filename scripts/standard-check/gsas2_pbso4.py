"""Lead sulfate on D1A (neutrons, 1.909 A) refined by GSAS-II: the outside values of the standard check
(src/app/standardCheck.test.ts). Run once with GSAS-II's own Python; the numbers are kept in gsas2_pbso4.json.

usage: python gsas2_pbso4.py <folder with PBSO4.CWN, inst_d1a.prm, PbSO4-Wyckoff.cif> <out.json>   (GSAS2_ROOT names GSAS-II)
Free: scale, 6 Chebyshev background terms, zero, cell, every position symmetry leaves free, one U per atom,
and the widths U, V, W, X, Y. The sample's own size and strain broadening is taken out: MATERIA has none for a fixed wavelength.
"""
import json, os, shutil, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, os.environ.get("GSAS2_ROOT", os.path.expanduser("~/.local/share/validation-engine/gsas2-env/GSAS-II")))
from GSASII import GSASIIscriptable as G2sc
from GSASII import GSASIIpath

data, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
work = tempfile.mkdtemp(prefix="pbso4_")
try:
    gpx = G2sc.G2Project(newgpx=os.path.join(work, "p.gpx"))
    hist = gpx.add_powder_histogram(os.path.join(data, "PBSO4.CWN"), os.path.join(data, "inst_d1a.prm"))
    phase = gpx.add_phase(os.path.join(data, "PbSO4-Wyckoff.cif"), phasename="PbSO4", histograms=[hist], fmthint="CIF")
    for hap in phase.data["Histograms"].values():
        hap["Size"][1][0] = hap["Size"][1][1] = 1e6
        hap["Mustrain"][1][0] = hap["Mustrain"][1][1] = 0.0
    hist.data["Sample Parameters"]["Scale"][1] = True
    gpx.data["Controls"]["data"]["max cyc"] = 25
    gpx.data["Controls"]["data"]["min dM/M"] = 1e-7
    for step in [
        {"set": {"Background": {"type": "chebyschev-1", "no. coeffs": 6, "refine": True}}},
        {"set": {"Cell": True, "Instrument Parameters": ["Zero"]}},
        {"set": {"Atoms": {a.label: "X" for a in phase.atoms()}}},
        {"set": {"Atoms": {a.label: "XU" for a in phase.atoms()}}},
        {"set": {"Instrument Parameters": ["U", "V", "W"]}},
        {"set": {"Instrument Parameters": ["U", "V", "W", "X", "Y"]}},
        {}, {},
    ]:
        gpx.do_refinements([step])
        print(hist.get_wR())
    gpx = G2sc.G2Project(os.path.join(work, "p.gpx"))
    hist, phase = gpx.histograms()[0], gpx.phases()[0]
    cov = gpx.data["Covariance"]["data"]
    esd = dict(zip(cov["varyList"], cov["sig"]))
    cell, cellesd = phase.get_cell_and_esd()
    axis = ["x", "y", "z"]
    res = {
        "note": "written by scripts/standard-check/gsas2_pbso4.py; do not edit",
        "gsas2": str(GSASIIpath.GetVersionNumber()),
        "wR": hist.get_wR(), "Rvals": {k: float(v) for k, v in cov["Rvals"].items() if isinstance(v, (int, float))},
        "cell": {k: [cell["length_" + k], cellesd["length_" + k]] for k in "abc"},
        "positions": {a.label + "." + axis[i]: [float(a.coordinates[i]), float(esd["0::dA%s:%d" % (axis[i], n)])]
                      for n, a in enumerate(phase.atoms()) for i in range(3) if "0::dA%s:%d" % (axis[i], n) in esd},
        "uiso": {a.label: [float(a.uiso), float(esd["0::AUiso:%d" % n])] for n, a in enumerate(phase.atoms())},
        "instrument": {k: v[1] for k, v in hist.data["Instrument Parameters"][0].items() if isinstance(v[1], (int, float))},
    }
    json.dump(res, open(out, "w"), indent=1)
finally:
    shutil.rmtree(work, ignore_errors=True)
