# The page says the probe it uses

2026-12-28

## What was wrong

The crystal page keeps its probe when another reflection file is loaded, and a loaded instrument or an opened project sets the probe before the file does.
The load message did not know that. A neutron CIF on a page set to X-rays was announced as "neutron, λ 2.5 Å, as the CIF names it", and the page calculated X-rays. The same happened the other way round, and with an X-ray CIF beside a neutron instrument.
That message went only to the browser's console, so on the page itself nothing was said at all. For a CIF that names a probe without a wavelength, the notice on the page was wrong too: "MATERIA used neutrons at 1.54 Å".

## What changed

The page's probe is read from the page itself (what it would save) and held against what the loaded files name. Where they differ, a line stands at the top of the page:

> “n.cif” names neutrons, but the page is set to X-rays. If the file is right, switch the probe on the page.

- On a time-of-flight page: “n.cif” names neutrons of one wavelength, but the page is set to time-of-flight neutrons. If the file is right, switch the probe on the page.
- A bare .hkl after a SHELX .ins: The structure file's CELL gives X-rays, but the page is set to neutrons. If the structure file is right, switch the probe on the page. The line goes when a CIF replaces the .ins. Without an .ins, a bare .hkl gives no line.
- The nuclear file and the magnetic partner each have their line, because the page calculates both with its own probe.
- The line follows the page: it goes when the probe is switched to the file's and comes when it is switched away, also by Back and Forward. ✕ hides it until the next load or switch.
- For a CIF without a wavelength, the notice says: Read “half.cif”: The CIF names X-rays but gives no wavelength. MATERIA assumed λ 0.71073 Å. Change it if that is wrong. It no longer claims a probe that the page does not use. For a partner, or on a time-of-flight page, it ends after "gives no wavelength", because the page does not take the wavelength from that file.

The console message of a nuclear file ends with the line's words where the two differ. That of a magnetic partner is as before.
Where file and page agree, and in the Agent's tools, every text is as before, letter for letter. No number, probe, wavelength or saved file changes, and what a file names is not saved.

## Evidence

- `src/app/ui/otherProbe.dom.test.ts` drives the app: five ways to a page with a probe of its own, each with an X-ray and a neutron CIF and .fcf, a bare .hkl, first files, a switch there and back, ✕, Back and Forward, a project opened over a file with a line, a file of the same name with another probe, no wavelength, time of flight, a magnetic partner and a replaced .ins. The text is held against the probe in the project that the app saves.
- 48 cases on main (68b439e4) and here: the saved projects and the page's whole text below the notices are byte-identical (times masked).
- With the program of main, the tests in which a file and a page differ fail, and those in which they agree pass.
- 100,000 invented reflections, three runs of the app in the test environment, main → here: load 2.5 s → 2.5 s, a switch of the probe 2.1 s → 2.3 s, Back 1.0 s → 1.1 s.

## Not done

- The page remembers the last nuclear file and the last partner file only. Back to an earlier partner file gives no line. (A nuclear file starts a new history, so Back does not reach an earlier one.)
- After a project is opened, nothing is known of what its files named, so there is no line.
- After Back to a SHELX .ins that a CIF had replaced, the CELL line does not come back (read in the program, not tested).
- The probe a file should get is not changed: that is a separate decision.
- A CIF that gives a wavelength but names no probe, or names two, still says "MATERIA assumed neutrons" on a page that is set to X-rays.
- A partner without a wavelength, where the probes agree, still says that a wavelength was assumed, though the page uses its own.
- Where the probes agree but a wavelength was typed on the page, the console message still gives the file's.
- A FullProf .int or a TOPAZ file is neutron data by its format but names no probe, so an X-ray page says nothing.
