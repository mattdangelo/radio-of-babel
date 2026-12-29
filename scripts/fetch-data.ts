// Downloads the cleaned Nottingham Music Database (GPL-3.0) into data/nottingham.
// It is only needed to retrain the model; the trained model is committed.
import { mkdir, writeFile } from "node:fs/promises";

const BASE = "https://raw.githubusercontent.com/jukedeck/nottingham-dataset/master/ABC_cleaned/";
const FILES = [
  "ashover", "hpps", "jigs", "morris", "playford", "reelsa-c", "reelsd-g",
  "reelsh-l", "reelsm-q", "reelsr-t", "reelsu-z", "slip", "waltzes", "xmas",
];

await mkdir("data/nottingham", { recursive: true });
for (const name of FILES) {
  const res = await fetch(`${BASE}${name}.abc`);
  if (!res.ok) throw new Error(`${name}.abc: HTTP ${res.status}`);
  await writeFile(`data/nottingham/${name}.abc`, await res.text());
  console.log(`fetched ${name}.abc`);
}
