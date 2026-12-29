// The Radio of Babel engine: no DOM, no audio. Safe to import anywhere.

import { Model, type ModelData } from "./model.ts";
import { Walker, songSymbols, tuneToSong, type Song } from "./song.ts";
import { formatAddress, parseAddress, readAt, shortest, sliceBits, sliceOf, type Position, type Slice, type Step } from "./coder.ts";
import { parseTune, splitTunes } from "./abc.ts";

export * from "./vocab.ts";
export * from "./song.ts";
export * from "./coder.ts";
export * from "./abc.ts";
export * from "./model.ts";
export * from "./describe.ts";

export interface Station {
  song: Song;
  /** The tune's slice of the dial. */
  slice: Slice;
  /** The shortest position inside the slice: the tune's address. */
  position: Position;
  address: string;
  /** How much information the tune holds: -log2 of its share of the dial. */
  bits: number;
  steps: Step[];
}

export class Radio {
  readonly model: Model;

  constructor(data: ModelData) {
    this.model = new Model(data);
  }

  get edition(): number {
    return this.model.data.edition;
  }

  walker(fidelity: number): Walker {
    return new Walker(this.model, fidelity);
  }

  /** The tune playing at a point on the dial. */
  tuneAt(x: Position, fidelity: number): Station {
    const { walker, slice, steps } = readAt(this.walker(fidelity), x);
    const position = shortest(slice);
    return { song: walker.song(), slice, position, address: formatAddress(position), bits: sliceBits(slice), steps };
  }

  /** The tune at an address string. */
  tuneAtAddress(address: string, fidelity: number): Station {
    return this.tuneAt(parseAddress(address), fidelity);
  }

  /**
   * Whether an address already pins down one tune, so that no letters added to
   * its end could change it: everything starting with it is inside one slice.
   */
  isComplete(address: string, fidelity: number): boolean {
    const x = parseAddress(address);
    const { low, width, scale } = this.tuneAt(x, fidelity).slice;
    const S = BigInt(Math.max(scale, x.bits));
    const end = (x.value + 1n) << (S - BigInt(x.bits));
    return end <= (low + width) << (S - BigInt(scale));
  }

  /** Where a song sits on the dial. */
  find(song: Song, fidelity: number): Station {
    const slice = sliceOf(this.walker(fidelity), songSymbols(this.model, song));
    return this.tuneAt(shortest(slice), fidelity);
  }

  /** Where a tune written in ABC notation sits on the dial (first tune in the text). */
  findAbc(abc: string, fidelity: number): Station & { title: string } {
    const tune = parseTune(splitTunes(abc)[0]);
    return { ...this.find(tuneToSong(this.model, tune), fidelity), title: tune.title };
  }

  /** A random point on the dial, precise enough for any tune. */
  randomPosition(random: () => number = Math.random): Position {
    let value = 0n;
    const bits = 4096;
    for (let i = 0; i < bits / 32; i++) value = (value << 32n) | BigInt(Math.floor(random() * 2 ** 32));
    return { value, bits };
  }
}
