# Attributions

The code of piano-games is licensed under the GNU Affero General Public
License, version 3 (see [LICENSE](LICENSE)). The works below come from other
authors. Each keeps its own license, and the AGPL does not cover them.

## Bravura (music font)

- **Files:** `fonts/Bravura.woff2`
- **Author:** Steinberg Media Technologies GmbH
- **License:** SIL Open Font License 1.1, full text in [fonts/OFL.txt](fonts/OFL.txt)
- **Source:** <https://github.com/steinbergmedia/bravura>
- **Use:** clefs, notes, accidentals and finger numbers on the staff (SMuFL glyphs)

"Bravura" is a Reserved Font Name: a changed version of the font must have
another name.

## Salamander Grand Piano (piano samples)

- **Files:** `sounds/piano/*.mp3`
- **Author:** Alexander Holm
- **License:** Creative Commons Attribution 3.0 Unported (CC BY 3.0),
  <https://creativecommons.org/licenses/by/3.0/>
- **Source:** Salamander Grand Piano V2, a Yamaha C5. The MP3 files are the
  copy in the Tone.js audio repository,
  <https://github.com/Tonejs/audio/tree/master/salamander>
- **Changes:** one velocity layer, one note every minor third from A0 to C8,
  converted to MP3. When it plays, the game shortens each sample to 6 seconds
  in mono and shifts the pitch for the notes between the samples.
- **Use:** the piano sound of the on-screen keyboard

The original readme of the samples is
[sounds/piano/README.txt](sounds/piano/README.txt).

## D3 (chart library)

- **Files:** `vendor/d3/d3.min.js`
- **Author:** Mike Bostock
- **License:** ISC, full text in [vendor/d3/LICENSE](vendor/d3/LICENSE)
- **Source:** the npm package `d3`, version 7.9.2, <https://d3js.org>
- **Changes:** none
- **Use:** the charts on the statistics page
