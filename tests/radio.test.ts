import { describe, expect, it } from "vitest";
import data from "../src/engine/model.json";
import {
  BARS, METERS, Radio, eventTicks, formatAddress, parseAddress, shortest,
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

  it("round-trips address text", () => {
    const x = shortest({ low: 12345n, width: 7n, scale: 20 });
    expect(parseAddress(formatAddress(x)).value >> BigInt(5 * formatAddress(x).length - x.bits)).toBe(x.value);
    expect(formatAddress({ value: 0n, bits: 0 })).toBe("");
  });
});
