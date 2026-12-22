# Decimal commas and empty fields

2026-12-22 · how columns of numbers are read from text files

## What a user saw

The powder reader split a line at commas and spaces together, in any mix, and
dropped what it could not read. Nothing on the page or in MCP said so.

| A line of an invented file | Before | Now |
| --- | --- | --- |
| `10,02 1234,5 35,1` | x = 10, y = 2, σ = 1234 | 10.02, 1234.5, 35.1 |
| `10,02;1234,5;35,1` | not read | 10.02, 1234.5, 35.1 |
| `10,02;1234;35` | not read | 10.02, 1234, 35 |
| `10,02 1234 35` | x = 10, y = 2, σ = 1234 | refused, with the line |
| `10.04 1,234 35` | y = 1, σ = 234 | refused, with the line |
| `10.02,,35` | y = 35 | left out, counted |
| `10.02,1234,` in every line | σ = 0, so weight 1 for every point | no σ |
| `10.02 12x4 35` | gone, unsaid | left out, counted |
| the same between two time-of-flight bins | also moved the bin before it by half a bin | that bin keeps its centre |
| G(r): `1,00 0,5` | r = 1, G = 0, σ = 5 | 1.00, 0.5 |
| h k l list: `1 0 0 100 5,2` beside `90,5 5,1` | σ dropped (unit weight); the next row gone | refused, with the line |
| GSAS-II CSV with an empty `obs` | 0 counts, σ = 1 | left out, counted |

## What changed

`parsers/numberTable.ts` is the one reader of columns of numbers. It looks at the
whole table before it reads a line:

- **Separator**: `;` anywhere; else commas, where nothing else stands between the
  numbers; else tabs or spaces.
- **Decimal comma**: only where a semicolon, a tab or spaces separate the columns, no
  number has two commas or a decimal point, and one of them at least cannot be a
  thousands separator ("10,02"). Where only spaces separate the columns, every number
  needs its comma too (the indices of an h k l list do not). Whole counts beside a decimal
  comma, `10,02;1234;35`, are read with semicolons and tabs: the owner's decision of
  2026-12-22.
- **Thousands separator**: commas that group three digits, in a file with decimal points
  whose columns are separated by semicolons or tabs.
- **Refused, naming the line**: everything else with commas; a file where more than one
  row in ten has another number of columns; between commas, numbers cut in two (a piece
  that starts with a zero after another number, a first column that stands still, or
  only two columns of whole numbers, which can be one: `10,5`, `1,234`).
- **An empty field in some rows keeps its place**, at the start of a line and between two
  tabs too: that row lacks a value. **A column that is empty in every row is layout** and
  is ignored, as main did, unless the file's own labels count it (`#L` in PDF files).

| Reader | Same error before | Now |
| --- | --- | --- |
| Powder x y [σ] (`powderData.ts`) | yes | the table |
| Reduced PDF (`pdfData.ts`) | yes, the same split | the table |
| Format detection (`detectFormat.ts`) | yes: `1,5 2,0 3,1` was an h k l list | the table |
| Plain h k l list (`hkl.ts`) | split at spaces; bad rows and bad σ vanished | the table |
| PDFgui fit (`fgrData.ts`) | split at spaces; bad rows vanished | the table |
| GSAS-II CSV (`gsasPattern.ts`) | an empty field was 0 | left out, counted |
| SHELX `.hkl`, `.fcf`, TOPAZ `.hkl` | no: fixed columns or spaces; bad rows counted | unchanged |
| GSAS histogram, GSAS-II reflection list, ILL, FullProf INSTRM 6 | no such split; see "Not done" | unchanged |
| k vectors, matrices and indices typed on the page | a decimal comma gives too many numbers and is not accepted | unchanged |

**Who is told what.** The page's notice bar: "Not every row was read of “comma.xy”: 2 rows
left out (lines 18 and 41: a field empty, missing or not a number)." The load messages the
code already wrote go to the browser's console only, so a count there would not have
been seen. MCP: `summary.rowsLeftOut` (`count`, and the first ten `lines`) from
`parse_powder_data` and `parse_pdf_data`; `dropped` and `problems` of an h k l list.
`parse_powder_data` with fewer than three points is an error now, as on the page; it gave
an empty pattern.

## Review, round 1

Each case was reproduced on the first version before it was changed (⇥ is a tab). Round 2
replaced the first two rows and widened the row `1,234`.

| Case | First version | Now |
| --- | --- | --- |
| `,10.02,35` in every row | x = 10.02, y = 35 | left out, counted |
| `10.02⇥⇥35` in every row | y = 35 | left out, counted |
| h k l list: `0;0;0;0,000;0,50`, then more rows | the list ended there, unsaid | read on |
| `10⇥001⇥2`; `10 100 2`, `10 110 3`, … | refused | read, as on main |
| `10.02, 1234, 35` above `10.04,1300,36` | refused | read |
| `10.02⇥1,234.0⇥35` | refused | 1234 |
| `10.10 1269 37 peak, strong` | refused | read |
| PDF and PDFgui rows with an empty r | not counted | counted |
| `END`, `Total counts 12345` below the data | counted as lost rows | a footer |
| `1,234`, `2,345`, `3,456` | two columns | refused |
| GSAS-II CSV with an empty calc | calculated as 0 | left out, counted |

## Review, round 2

Round 1 took every empty field for a missing value, so a file with a tab before each line
lost all its rows. Each case was reproduced on round 1's version (`c62f701`) first.

| Case | Round 1 | Now |
| --- | --- | --- |
| `⇥10.00⇥1234⇥35` in every row (powder, PDF, h k l) | every row left out | read |
| `10.02⇥⇥35` in every row | every row left out | x, y = 35, as on main |
| `10.02⇥⇥` in every row | every row left out | refused: one column of numbers |
| `50.02⇥⇥35` above rows separated by spaces | y = 35, unsaid | left out, counted |
| `10.02, 120,3` above `10.04,130,4` | refused | read |
| `9.50, 21,812.225, 164.93` | refused | refused |
| `10.02,100,2`, `10.02,110,3`, … (x stands still, decimal points) | refused | read |
| `10,5`, `11,25`, `12,375` | two columns | refused |
| PDFgui fit `1.0,0.5,0,0,` under five labels | the residual read as 0 | left out, counted |
| GSAS-II CSV: `END`, `# end of scan` | counted as lost rows | ignored |

## Evidence

- `parsers/numberTable.test.ts`: 71 tests. The first 41 were run against main's readers:
  31 fail, on the values in the first table; the other 10 are files main read right.
- **Never another number.** One of the tests writes 40 random tables in every mix of six
  separators, two decimal marks and five thousands marks, and asks for the numbers
  written or an error, except where one character has two jobs. A run of 2500 tables
  on round 2's version found nothing else.
- **Files that main read right read the same**: 9000 random files on round 2's version,
  6000 with spaces or tabs (also a tab before each line, or two between the columns) and
  3000 with commas and decimal points (half of them with a space after some commas). 8999
  gave main's points to the last bit, none left out; one was refused, `5.02, 79,658.9`
  beside commas with a space. Leading zeros, exponents, headers, remarks and a first
  column that repeats were among them, uneven rows were not. Run once, not in the suite.
  The bundled patterns are in the suite.
- In the app (dev server, Chromium), on the first version: a file with decimal commas and
  two empty fields, and a file that is refused, which left the page as it was.

What no reader can tell is in docs/LIMITATIONS.md: one character with two jobs, in a table
where no number shows it.

## What changes for users

- **Load the data again** if the file had decimal commas, a comma at the end of each line,
  or empty fields. A saved project keeps the points as they were read then, and does not
  say so.
- Files that loaded and are refused now: those with commas that can be read two ways;
  commas and spaces mixed between the numbers, even where the numbers came out right
  (`10.02, 1234 35`); more than one row in ten with another number of columns.
- So are two columns of whole numbers with a bare comma between them (`1000,5`,
  `1010,16`): a space after the comma, or another separator, says that there are two.
- Rows that gave a point and do not now: in a file where only some rows have them, a row
  with two tabs in a row (`10.02⇥⇥1234`), or one that starts with a tab or a comma; a row
  without σ in a file whose other rows have one (it was weighed √y); a row with more or
  fewer columns than the table. A first line
  of numbers that is no data (`5 0.02 120`) was a point and is left out now.
- Switching the unit of a stored file that is refused now leaves the page as it is and
  says why.

## Not done

- **ILL files**: a token that is not a number is skipped, which shifts every later pair of
  flag and count (`illPowder.ts`). Not seen in a real file.
- **GSAS histograms and GSAS-II reflection lists** drop rows they cannot read, uncounted.
- **SHELX, `.fcf` and TOPAZ files**: the rows left out are counted, but the count goes to
  the console, not the notice bar.
- **FullProf `.int`** (another pull request's file): read by its declared columns, so no
  such split. A σ that is blank or not a number is dropped, unsaid, and the reflection
  gets unit weight.
