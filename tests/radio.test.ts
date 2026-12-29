import { describe, expect, it } from "vitest";
import data from "../src/engine/model.json";
import { EXAMPLES } from "../src/examples.ts";
import {
  BARS, parseTune, METERS, Radio, eventTicks, formatAddress, parseAddress, shortest,
} from "../src/engine/index.ts";

const radio = new Radio(data);

// A small deterministic random source so failures can be reproduced.
function seeded(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
}

const ODE = `X:1
T:Ode to Joy
M:4/4
L:1/4
K:D
FFGA|AGFE|DDEF|F3/2E/2 E2|FFGA|AGFE|DDEF|E3/2D/2 D2|
EEFD|EF/2G/2FD|EF/2G/2FE|DEA,2|FFGA|AGFE|DDEF|E3/2D/2 D2|]`;

describe("the dial", () => {
  for (const fidelity of [0, 5, 10]) {
    it(`gives every point a whole tune with exactly one address (fidelity ${fidelity})`, () => {
      const random = seeded(fidelity + 1);
      for (let i = 0; i < 20; i++) {
        const station = radio.tuneAt(radio.randomPosition(random), fidelity);
        expect(station.song.bars).toHaveLength(BARS);
        for (const bar of station.song.bars) {
          expect(bar.reduce((s, e) => s + eventTicks(e), 0)).toBe(METERS[station.song.meter].ticks);
        }
        // The address plays the same tune, and finding the tune gives the same address.
        const again = radio.tuneAtAddress(station.address, fidelity);
        expect(again.song).toEqual(station.song);
        expect(radio.find(station.song, fidelity).address).toBe(station.address);
      }
    });
  }

  it("finds a pasted tune and plays it back", () => {
    const station = radio.findAbc(ODE, 10);
    expect(station.title).toBe("Ode to Joy");
    const back = radio.tuneAtAddress(station.address, 10);
    expect(back.song).toEqual(station.song);
    // The model makes a real tune far cheaper to address than a uniform reading does.
    expect(station.bits).toBeLessThan(radio.findAbc(ODE, 0).bits * 0.7);
  });

  for (const ex of EXAMPLES) {
    it(`reads the example "${ex.title}" whole and finds it`, () => {
      // Every written bar survives parsing (no pickup or ending is dropped).
      const written = ex.abc.split("\n").filter((l) => !/^[A-Z]:/.test(l)).join("").split("|").filter((b) => b.trim() && b.trim() !== "]").length;
      expect(parseTune(ex.abc).bars).toHaveLength(written);
      const station = radio.findAbc(ex.abc, 10);
      expect(radio.tuneAtAddress(station.address, 10).song).toEqual(station.song);
    });
  }

  it("uses the first 16 bars of a long tune and ends a short one on its ending", () => {
    const bars = Array.from({ length: 20 }, (_, i) => "CDEFGABc".slice(i % 4, i % 4 + 1) + "4").join("|");
    const long = radio.findAbc(`M:4/4\nL:1/4\nK:C\n${bars}|]`, 10).song;
    const first = radio.findAbc(`M:4/4\nL:1/4\nK:C\n${bars.split("|").slice(0, 16).join("|")}|]`, 10).song;
    expect(long).toEqual(first);
    // Happy Birthday is 9 bars: the song still finishes on its last bar.
    const hb = EXAMPLES.find((e) => e.title === "Happy Birthday")!;
    const song = radio.findAbc(hb.abc, 10).song;
    const tune = parseTune(hb.abc);
    expect(song.bars[BARS - 1]).toEqual(song.bars[tune.bars.length - 1]);
  });

  it("knows when an address is complete", () => {
    const full = "R7TDEWMYN1W3W8XBKNMSZMPH8Z3MVTEG0DNMTZK2G";
    expect(radio.isComplete(full, 2)).toBe(true);
    for (const more of ["0", "F", "Z", "ZZZZ"]) {
      expect(radio.tuneAtAddress(full + more, 2).address).toBe(full);
    }
    // Later letters still matter here, even though adding a 0 alone changes nothing.
    expect(radio.isComplete("5A", 2)).toBe(false);
    expect(radio.isComplete("", 2)).toBe(false);
    // The same address read at another fidelity can have room left.
    expect(radio.isComplete(full, 0)).toBe(false);
  });

  it("round-trips address text", () => {
    const x = shortest({ low: 12345n, width: 7n, scale: 20 });
    expect(parseAddress(formatAddress(x)).value >> BigInt(5 * formatAddress(x).length - x.bits)).toBe(x.value);
    expect(formatAddress({ value: 0n, bits: 0 })).toBe("");
  });
});
