# The instrument in the GSAS-II bundle

**Net −16 program lines** (55 added, 71 removed, without tests and docs). Each test failed first and again with its fix removed. In the table, `\n` starts a new file line.

| Error and cause | Before | After | Test that failed |
| --- | --- | --- | --- |
| D07 / E02. The patch omitted both edited constants and missed parentheses in keys. | `Polariz.:0.7\nI(L2)/I(L1):0.5` | `Polariz.:0.99\nI(L2)/I(L1):0.1` | writes the edited X-ray constants before and after reopening, on the page and through MCP |
| D08. U consumed the rest of its line. | `U:4` | `U:4\nV:-2\nW:8\nX:6\nY:7` | patches every pair on a shared line, writing U, V, W as variances |
| D09 / E15. A second difC search ignored the recorded bank. | `Bank:1\ndifC:8000\n2-theta:40` | `Bank:2\ndifC:8000\nZero:5\n2-theta:75\nfltPath:32\nAzimuth:12\nZ:4` | writes the session bank after an unread bank (equal difC) |
| Review 1. The constants came from the instrument, not from the pattern the fit reads. An MCP client can send the two with different values, or no instrument. | `Polariz.:0.7` | the pattern's `Polariz.:0.99` | writes the edited X-ray constants before and after reopening, on the page and through MCP |
| Review 1. The recorded bank cannot be read, another can: that other bank was written as "the bank this fit used" (an error of this change's first version). | bank 1's lines | the instrument in use | writes the session bank after an unread bank |
| T-1b. The generator used fixed zeros without a fitted profile. | `X:0\nY:0\nZ:0` | `X:9\nY:10\nZ:11` | preserves each TOF profile coefficient from the instrument |

A key written in other capitals (`difc:`), which the page reads, is now patched too.

Every bank under a `#Bank N:` heading is now cut out and patched, by one rule. Before, a constant-wavelength file with such headings, or a file of one bank with one, went out unpatched, and the README said so.

The README's sentence on a patched file now reads: "with the refined profile (zero, peak shape, calibration) and any edited X-ray constants written in where the file has them; every other value is unchanged." It said "every other line", which is not so where values shared a line.

**Against main.** 19 bundles with invented files. In the ordinary ones (X-ray with one and two wavelengths, neutron, one and five time-of-flight banks, no instrument file, with and without a fit) only that sentence differs. The instrument files are identical, byte for byte.

## Not done

- A file without a `Polariz.` or `I(L2)/I(L1)` line gets none, so an edit of that constant on the page is not in the bundle. The README says "where the file has them".
- Lines written `key=value` or `key value`, which the page reads and GSAS-II does not, are not patched.
- Bank headings GSAS-II does not write itself (`#bank 2`, `# Bank 2`) are not taken as headings, as the page does not either. The original file then goes out unpatched and the README says so. Main cut out one bank.
- MCP's `export_bundle` takes no bank number: of two banks with the same difC it still writes the first.
- In a file with Windows line ends, a line that is split at a `;` ends the Unix way. The values are the same.
- A comment inside a bank that itself starts with `# Bank N` stops the patching: the original file goes out and the README says so.
- The bundle was not opened in GSAS-II. The full suite ran only in CI.
