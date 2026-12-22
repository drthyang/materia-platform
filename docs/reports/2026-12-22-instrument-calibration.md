# Calibrating a time-of-flight instrument from a standard (task 022, part D)

The Copilot's `export_instrument` calibrates every bank of a NIST SRM 640e silicon standard's
time-of-flight data in GSAS-II's convention and offers the calibrated GSAS-II `.instprm`
(`app/instrumentCalibration.ts`, `agent/instrumentExport.ts`). Nothing on the page changes.

## The owner's choice (a), 2026-12-22

A term that, refined, runs to its bound is one the bank does not determine (here the rise time α
of a low-resolution bank). It is held at the starting file's value, as the tool's text says of a
term the data cannot separate, and named; the bank is then not clean: like a flagged bank, it is
left out of the file unless `banks` names it (`cleanBank`). Before, the term was held at its
value before the step and the bank could be written.

## The Copilot's tool, word for word

`export_instrument`, "Calibrate the instrument and write its file":

> Powder page, time-of-flight only, when the loaded data are a line-position standard (NIST SRM 640e silicon). Calibrates the instrument against it, bank by bank over every bank of the data file, in GSAS-II's convention: the standard's cell held at its certified value; its sample terms held at size 1 µm and Lorentzian microstrain 1000; then freed in turn, each added to the last: difC, the zero, difA when the bank's d-range separates it, α β₀ β₁, σ₀ σ₁ σ₂, X Y; then the standard's U_iso with the instrument held, the two alternating until settled. A term the data cannot separate is held at the starting file's value and named; so is one that, refined, runs to its bound, and its bank is then flagged. Then offers the user a GSAS-II .instprm: one #Bank N block per calibrated bank, numbered as the data's banks, the starting file's other lines kept, the standard and the convention on each bank's header line. Needs the standard and the temperature the data were measured at: when the data do not state the temperature, ask the user (ask_user); never assume one. Away from the certificate's 22.5 °C it needs the standard's cell at that temperature from the user (latticeA). Starts from the loaded GSAS-II instrument file. Returns per bank each term with its esd and starting value, the fit window in d, wR and GoF, U_iso, and flags (not calibrated, low statistics, a term at its bound, not separable, not settled; a term held for a correlation is named without flagging the bank); a flagged bank is left out of the file unless `banks` names it. Changes nothing on the page.

## Validation: synthetic banks of known truth

`agent/exportInstrument.test.ts`: two synthetic SRM 640e banks simulated from a known
instrument (`scripts/instrument-calibration/simulate_standards.py`, the truth in
`testSupport/calibrationKnownTruth.json`), calibrated from a starting file off the truth, read as
GSAS-II's FXYE (bin edges) as `main` reads it since #258.

| Bank | Term | Truth | Calibrated | (calibrated − truth)/esd |
|---|---|---|---|---|
| 3 | difC | 15000 | 15000.083 ± 0.75 | +0.1 |
| 3 | Zero | 20 | 19.868 ± 0.47 | −0.3 |
| 3 | difA | 16 | 16.053 ± 0.22 | +0.2 |
| 3 | alpha | 0.05 | 0.04760 ± 0.00093 | −2.6 |
| 3 | beta-0 | 0.0088 | 0.008777 ± 0.000029 | −0.8 |
| 3 | beta-1 | 0.085 | 0.08464 ± 0.00036 | −1.0 |
| 3 | sig-0 | 300 | 296 ± 14 | −0.3 |
| 3 | sig-1 | 1300 | 1269 ± 20 | −1.5 |
| 3 | sig-2 | 5 | 8.1 ± 2.7 | +1.2 |
| 3 | X | 62 | 61.83 ± 0.46 | −0.4 |
| 3 | Y | −1 | −1.06 ± 0.21 | −0.3 |
| 2 | difC | 3800 | 3808.47 ± 0.88 | +9.6 |
| 2 | Zero | −5 | −8.06 ± 0.33 | −9.3 |
| 2 | difA | −2.5 | −4.78 ± 0.66 | −3.5 |
| 2 | alpha | 1.1 | 1.43, held (the starting file's) | — |

Bank 3 (high resolution, 47 reflections, d 0.572–3.197 Å, wR 2.91 %, GoF 1.01): clean, written,
every calibration term within 3 esd of the truth (0.1 to 0.3). Bank 2 (low resolution, 51
reflections, d 0.582–3.193 Å, wR 1.82 %, GoF 1.01): flagged and left out. Its flags, word for
word:

- "alpha held at 1.43: refined, it ran to its bound (the bank does not determine it)."
- "Not separable: at the end difA and beta-0 correlate at 0.998; this bank does not tell them apart."
- "Not separable: at the end difA and beta-1 correlate at 0.980; this bank does not tell them apart."
- "Not settled: after 20 cycles a block still moves by more than 0.1 esd."

Its difC and Zero sit 9 to 10 esd from the truth: this is why it is not written. Since #200
(THY-90, reflections follow the fit window) bank 2 converges this way; α runs to its bound and,
held, leaves the calibration biased. Under (a) such a bank is flagged instead of written.

`cleanBank` is tested on its own: a calibrated, separable, settled bank is clean; one with a
term held for a correlation still is; one with a term at its bound is not.

## Not done

- LaB₆ (SRM 660c), constant wavelength, the thermal-expansion correction, FullProf `.irf`.
- GSAS-II itself was not run on the written file: no GSAS-II install is on this machine.
