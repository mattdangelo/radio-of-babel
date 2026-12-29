# Radio of Babel

A radio dial that tunes across every possible tune. By [Matt D'Angelo](https://mattdangelo.co).

[The Library of Babel](https://libraryofbabel.info/) holds every possible page of text, and [The Canvas of Babel](https://www.canvasofbabel.com/) every possible image. Sound versions exist too. They share one problem: open any page at random and you get noise.

Radio of Babel holds every possible 16-bar tune, and almost every point on the dial plays something that sounds like music.

## How it works

The dial is the interval from 0 to 1, and every point on it is a tune. To read a point, the engine makes the tune's choices in order: time signature, key, then for each bar either "repeat an earlier bar" or a new bar, one note at a time. Each choice splits the current slice of the dial into smaller slices, one per option, **as wide as that option is likely**. Wherever the needle sits, it's inside one slice per choice, and those choices are the tune. This is [arithmetic coding](https://en.wikipedia.org/wiki/Arithmetic_coding), with the dial position as the coded message.

- **Nothing is left out.** Every option keeps at least a sliver, so every tune that fits the format is somewhere on the dial, and the rules give each one exactly one slice.
- **Random is musical.** Likely notes get wide slices, so a random point most probably lands on likely notes.
- **Addresses measure surprise.** A station's address is the shortest binary fraction inside its slice. Predictable tunes have wide slices and so short addresses. *Ode to Joy* needs 167 bits at full fidelity, against 312 with the model off.
- **Fidelity.** At 0 every option gets the same width, and you're back to the original Library of Babel: every tune equally likely, and it sounds like it.

How likely each note is comes from a small n-gram model (Witten-Bell smoothing over the meter, position in the bar, phrase position and the previous two notes), trained on about 1,000 tunes from the [Nottingham folk music database](https://github.com/jukedeck/nottingham-dataset). No tune from the dataset is stored or played; the counts only decide how wide each slice is.

Chords, voice and tempo are worked out from the notes and the address, so they add nothing to the address.

### Determinism

An address has to play the same tune in every browser, forever. So:

- the coder uses exact `BigInt` arithmetic: every frequency table sums to 2^16, which makes every slice boundary an exact binary fraction, with no rounding and no limit on zoom;
- the model uses only `+ − × ÷` on doubles, which JavaScript defines exactly (IEEE 754), and never `Math.log`, `Math.exp` and the like, whose results can differ between engines;
- the trained model is committed as `src/engine/model.json` and versioned as an **edition** (it's in every link: `#edition/address/fidelity`). Retraining or changing the grammar moves every station, so bump `EDITION` in `scripts/train.ts` when you do.

## Layout

| Path | What it is |
| --- | --- |
| `src/engine/` | The engine: ABC parser, model, tune grammar, coder. No DOM or audio, so it can be imported by other sites. |
| `src/audio/synth.ts` | Web Audio playback: four voices, bass and chords, reverb, tuning static. |
| `src/ui/` | The dial and the piano roll (canvas). |
| `src/main.ts` | The page. |
| `scripts/` | Fetching the dataset and training the model. |
| `tests/` | Round-trip tests: every point plays one whole tune, every tune has exactly one address. |

## Running it

```sh
npm install
npm run dev       # http://localhost:5173
npm test
npm run build     # static site in dist/, works from any folder
```

To retrain the model:

```sh
npm run fetch-data
npm run train
```

## License

GPL-3.0-or-later. The model is derived from the Nottingham dataset, which is GPL-3.0.
