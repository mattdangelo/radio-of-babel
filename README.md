# Radio of Babel

A radio dial that tunes across every possible tune. Listen at [radio.mattdangelo.co](https://radio.mattdangelo.co).

![The radio playing a station, with the dial, the controls and the tune as a piano roll](docs/radio.png)

[The Library of Babel](https://libraryofbabel.info/) holds every possible page of text, and [The Canvas of Babel](https://www.canvasofbabel.com/) every possible image. Sound versions exist too. They share one problem, which is that any page you open at random is noise.

Radio of Babel holds every possible 16-bar tune, and almost every point on the dial plays something that sounds like music.

## How it works

The dial is the interval from 0 to 1, and every point on it is a tune. To read a point, the engine makes the tune's choices in order. First the time signature, then the key, then for each bar either "repeat an earlier bar" or a new bar, one note at a time. Each choice splits the current slice of the dial into smaller slices, one per option, **as wide as that option is likely**. Wherever the needle sits, it is inside one slice per choice, and those choices are the tune. This is [arithmetic coding](https://en.wikipedia.org/wiki/Arithmetic_coding), with the dial position as the coded message.

Zoom in and the dial shows the choice being made at the needle. Here the first note is being chosen, and likely notes like G♯5 and B5 get wide slices while unlikely ones get slivers.

![The dial zoomed in on the choice of the first note, with wide slices for likely notes](docs/dial-zoomed.png)

- **Nothing is left out.** Every option keeps at least a sliver, so every tune that fits the format is somewhere on the dial, and the rules give each one exactly one slice.
- **Random is musical.** Likely notes get wide slices, so a random point most probably lands on likely notes.
- **Addresses measure surprise.** A station's address is the shortest binary fraction inside its slice. Predictable tunes have wide slices and so short addresses. *Ode to Joy* needs 167 bits at full fidelity, against 312 with the model off.
- **Fidelity.** At 0 every option gets the same width. That is the original Library of Babel, where every tune is equally likely, and it sounds like it.

How likely each note is comes from a small n-gram model, trained on about 1,000 tunes from the [Nottingham folk music database](https://github.com/jukedeck/nottingham-dataset). It uses Witten-Bell smoothing over the meter, the position in the bar, the position in the phrase and the previous two notes. No tune from the dataset is stored or played. The counts only decide how wide each slice is.

Chords, voice and tempo are worked out from the notes and the address, so they don't make the address any longer.

### Determinism

An address has to play the same tune in every browser, forever. Three things make sure of that.

- The coder uses exact `BigInt` arithmetic. Every frequency table sums to 2<sup>16</sup>, which makes every slice boundary an exact binary fraction, with no rounding and no limit on zoom.
- The model uses only `+ − × ÷` on doubles, which JavaScript defines exactly (IEEE 754). It never uses `Math.log`, `Math.exp` and the like, whose results can differ between engines.
- The trained model is committed as `src/engine/model.json` and versioned as an **edition**, which is part of every link (`#edition/address/fidelity`). Retraining or changing the grammar moves every station, so bump `EDITION` in `scripts/train.ts` when you do.

## Layout

| Path | What it is |
| --- | --- |
| `src/engine/` | The engine, with the ABC parser, model, tune grammar and coder. It has no DOM or audio code, so other sites can import it. |
| `src/audio/` | Web Audio playback, with four voices, bass and chords, reverb and tuning static. |
| `src/ui/` | The dial and the piano roll, drawn on canvas. |
| `src/main.ts` | The page. |
| `scripts/` | Fetching the dataset and training the model. |
| `tests/` | Round-trip tests. Every point plays one whole tune, and every tune has exactly one address. |

## Running it

```sh
npm install
npm run dev       # a local server that reloads as you edit
npm test
npm run build     # the static site, in dist/ (it works from any folder)
```

To retrain the model, run

```sh
npm run fetch-data
npm run train
```

## License

GPL-3.0-or-later. The model is derived from the Nottingham dataset, which is GPL-3.0.
