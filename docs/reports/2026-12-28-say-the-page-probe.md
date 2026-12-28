# The page says the probe it uses

2026-12-28

## What was wrong

The crystal page keeps its probe when another reflection file is loaded, and a loaded instrument or an opened project sets the probe before the file does.
The load message did not know that. A neutron CIF on a page set to X-rays was announced as "neutron, λ 2.5 Å, as the CIF names it", and the page calculated X-rays. The same happened the other way round, and with an X-ray CIF beside a neutron instrument.
That message went only to the browser's console, so on the page itself nothing was said at all. For a CIF that names a probe without a wavelength, the notice on the page was wrong too: "MATERIA used neutrons at 1.54 Å".

## What changed

After the load, the probe is read from the page itself (what it would save). Where it is not the one the file names, a line appears at the top of the page, and the console message ends with the same words:

> “n.cif” names neutrons, but the page stays on X-rays, λ 2.5 Å. If the file is right, switch the probe on the page.

- The wavelength is the page's own: one typed on the page stays, whatever the file gives.
- On a time-of-flight page: “n.cif” names neutrons of one wavelength, but the page stays on time-of-flight neutrons.
- A bare .hkl after a SHELX .ins: The structure file's CELL gives X-rays, but the page stays on neutrons, λ 0.71073 Å. Without an .ins, a bare .hkl gives no line.
- A magnetic partner file gives the same line, because the page calculates it with its own probe.
- For a CIF without a wavelength, the notice keeps "gives no wavelength" and drops the assumption that the page does not use.

The line goes when the probe is switched to the file's, when other reflections or a project are loaded, or when it is dismissed. Where the probes agree, every message is as before, letter for letter.

No number, probe, wavelength or saved file changes.

## Evidence

- `src/app/ui/otherProbe.dom.test.ts` drives the app: five ways to a page with a probe of its own, each with an X-ray and a neutron CIF and .fcf, a bare .hkl, first files, a typed wavelength, time of flight, a magnetic partner and a SHELX .ins. The text is held against the probe and the wavelength in the project that the app saves.
- 48 cases on main (68b439e4) and here: the saved projects and the page's whole text below the notices are byte-identical (times masked).
- On main the tests of a file and a page that differ fail, and those of a file and a page that agree pass.

## Not done

- The probe a file should get is not changed: that is a separate decision.
- A CIF that gives a wavelength but names no probe, or names two, still says "MATERIA assumed neutrons" on a page that stays on X-rays.
- A time-of-flight page still says "MATERIA used neutrons at 1.54 Å" for a neutron CIF without a wavelength.
- Where the probes agree but a wavelength was typed on the page, the console message still gives the file's.
- A FullProf .int or a TOPAZ file is neutron data by its format but names no probe, so an X-ray page says nothing.
