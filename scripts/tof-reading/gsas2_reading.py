"""GSAS-II's own reading of time-of-flight data files, for src/parsers/tofReading.test.ts.

  python gsas2_reading.py        (needs GSAS-II; GSAS2_ROOT names its checkout, default
                                  ~/.local/share/validation-engine/gsas2-env/GSAS-II)

Writes src/parsers/gsas2TofReading.json: for each synthetic file below, the text, and the
x, y and weight arrays GSAS-II holds after it imported the file (GSASIIscriptable
add_powder_histogram, which runs load_pwd_from_reader, GSASIIscriptable.py:650-663). The
MATERIA test reads the same text and must find GSAS-II's points: every point GSAS-II weights,
at its abscissa, with its intensity and esd 1/sqrt(w).

The files are synthetic (made up here), so the test needs neither GSAS-II nor any data file.
"""
import json
import os
import subprocess
import sys
import tempfile

import numpy as np

ROOT = os.environ.get("GSAS2_ROOT", os.path.expanduser("~/.local/share/validation-engine/gsas2-env/GSAS-II"))
sys.path.insert(0, ROOT)
from GSASII import GSASIIscriptable as G2sc  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "src", "parsers", "gsas2TofReading.json")

INSTPRM = """#GSAS-II instrument parameter file; do not add/delete items!
Type:PNT
Bank:1.0
fltPath:20.0
2-theta:90.0
difC:5000.0
difA:0.0
difB:0.0
Zero:0.0
alpha:1.0
beta-0:0.05
beta-1:0.0
beta-q:0.0
sig-0:0.0
sig-1:10.0
sig-2:0.0
sig-q:0.0
X:0.0
Y:0.0
Z:0.0
Azimuth:0.0
"""


def slog_rows(start, dtt, n, rng, zero_at=(), zero_esd_at=()):
    """n channels of constant dt/t, as a Mantid reduction writes them: x, y, esd."""
    rows = []
    for i in range(n):
        x = start * (1 + dtt) ** i
        y = 40.0 + 25.0 * np.exp(-0.5 * ((i - n / 2) / 1.5) ** 2) + rng.uniform(-2, 2)
        e = np.sqrt(y) * 0.3
        if i in zero_at:
            y = 0.0
        if i in zero_esd_at:
            e = 0.0
        rows.append((x, y, e))
    return rows


def main():
    rng = np.random.default_rng(20261130)
    b1 = slog_rows(5000.0, 0.0008, 14, rng, zero_at=(5,), zero_esd_at=(9,))
    b2 = slog_rows(9000.0, 0.0010, 9, rng)
    # Two banks; the header does NOT say "Y multiplied by the bin widths": GSAS-II divides by the width all the same.
    gsa = ["Synthetic TOF histogram for the GSAS-II reading test", "# Instrument: made up"]
    gsa.append("BANK 1 %d %d SLOG 5000 6000 0.0008 0 FXYE" % (len(b1), len(b1)))
    gsa += ["%18.9f %18.9f %18.9f" % r for r in b1]
    gsa.append("# Total flight path 20.0m, tth 90deg, DIFC 5000.0")
    gsa.append("BANK 2 %d %d SLOG 9000 10000 0.0010 0 FXY" % (len(b2), len(b2)))
    gsa += ["%18.9f %18.9f" % r[:2] for r in b2[:6]]
    # GSAS-II stops a bank's records at the first line starting with '#': the rows after it are not read.
    gsa.append("# a comment inside the bank")
    gsa += ["%18.9f %18.9f" % r[:2] for r in b2[6:]]
    gsa_text = "\n".join(gsa) + "\n"
    xye_rows = slog_rows(3000.0, 0.0012, 11, rng, zero_at=(3,))
    xye_text = "# Synthetic TOF xye\n# TOF Y E\n" + "\n".join("%.6f %.6f %.6f" % r for r in xye_rows) + "\n"

    cases = {}
    with tempfile.TemporaryDirectory() as d:
        inst = os.path.join(d, "synthetic.instprm")
        open(inst, "w").write(INSTPRM)
        files = {"gsa": ("synthetic.gsa", gsa_text, [1, 2]), "xye": ("synthetic.xye", xye_text, [None])}
        for key, (name, text, banks) in files.items():
            path = os.path.join(d, name)
            open(path, "w").write(text)
            for bank in banks:
                gpx = G2sc.G2Project(newgpx=os.path.join(d, "%s_%s.gpx" % (key, bank)))
                kw = {"databank": bank} if bank is not None else {}
                h = gpx.add_powder_histogram(path, inst, fmthint="GSAS powder" if key == "gsa" else "Topas xye", **kw)
                x, y, w = (np.asarray(h.getdata(k), float) for k in ("x", "yobs", "yweight"))
                cases["%s%s" % (key, "" if bank is None else "_bank%d" % bank)] = {
                    "file": key, "bank": bank, "x": x.tolist(), "y": y.tolist(), "w": w.tolist()}
    sha = subprocess.run(["git", "-C", ROOT, "rev-parse", "--short", "HEAD"], capture_output=True, text=True).stdout.strip()
    out = {"note": "written by scripts/tof-reading/gsas2_reading.py; do not edit",
           "gsas2": "GSAS-II git %s" % sha, "files": {"gsa": gsa_text, "xye": xye_text}, "cases": cases}
    json.dump(out, open(OUT, "w"), indent=1)
    print("wrote", os.path.normpath(OUT), {k: len(v["x"]) for k, v in cases.items()})


if __name__ == "__main__":
    main()
