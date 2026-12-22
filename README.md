# CueProof

Four game sounds. Four correct names and durations. Three bad exports.

CueProof checks a batch of unprocessed WAV cuts against the master recording and an integer cue sheet. A local Knolo pack lets a reviewing agent look up and cite the rule behind each diagnosis. Both parts work offline after installation.

**Try it without installing anything.** Download and extract the repository, then open [studio.html](studio.html) in a browser. Choose `lock.wav` and listen to A and B. On `deal.wav`, inspect the numbers under two nearly identical waveforms. The exported first stereo pair is the intended second pair.

| Synthetic test | Observation | Evidence |
| --- | --- | --- |
| draw.wav | Every PCM frame matches its interval. | [Rule](rules/exact.md) · [Replay](proof/exact.verify.json) |
| lock.wav | Contains the entire draw cue. | [Rule](rules/wrong-window.md) · [Replay](proof/wrong-window.verify.json) |
| deal.wav | Starts one frame late, a difference of about 20.83 µs at 48 kHz. | [Rule](rules/one-frame-late.md) · [Replay](proof/one-frame-late.verify.json) |
| win.wav | Left and right are reversed. | [Rule](rules/channels-swapped.md) · [Replay](proof/channels-swapped.verify.json) |
| Separate test with draw.wav omitted | Hold the delivery for review. | [Rule](rules/hold.md) · [Replay](proof/hold.verify.json) |

## Check your own cuts

Use Node.js 22 or 24. The audio checker has no package dependencies. It reads a master WAV, a JSON cue sheet and a flat directory of exported WAVs. It leaves the files untouched.

```sh
node check.cjs --demo
node check.cjs master.wav cues.json path/to/exports
```

A cue starts at the frame named by `start` and stops just before `end`. For example, these two cues occupy the first 600 ms at 48 kHz.

```json
[
  {"name":"draw.wav","start":0,"end":14400},
  {"name":"lock.wav","start":14400,"end":28800}
]
```

Use unique filenames, exact letter case and disjoint intervals. Frame numbers start at zero. The JSON output includes the first differing frame relative to each cut. Exit codes are 0 for an all-exact batch or a successful demo, 1 for any flagged clip and 2 for an input error.

Scope is mono or stereo RIFF PCM16 with matching sample rates. Container metadata can differ. Multiple equally plausible causes produce `different`. Intentional effects, fades or resampling require another comparison method. The program loads the batch into memory, so use small batches of trusted files. An incorrect cue sheet can still give a perfect match.

## Reproduce the Knolo evidence

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
npx --no-install knolo receipt verify proof/one-frame-late.receipt.json --pack proof/files.v5
npx --no-install knolo receipt cite proof/one-frame-late.receipt.json --pack proof/files.v5
```

[Full decision log](proof/report.json) · [Sample verification](proof/one-frame-late.verify.json) · [Sample citation](proof/one-frame-late.cite.json) · [Pin](proof/pin.json)

- SHA-256 `91f0026afc28218c4de19780e115c6674559722b7ecb2c962dbb5082751d7cd9`
- State root `sha256-c9ab77e9097f958a1d12690eecdd8b59dc5e0fd1e8c9775d5950baccd24f41e9`

The tests rebuild and export just the five notes in [rules](rules) with Knolo Box 0.1.2. A fresh local MCP 0.2.4 process mounts the exported copy, checks status and pin, searches for each heading and reads the selected object at that root. CLI 6.2.11 exports redacted receipts, verifies both new and saved bundles and reproduces each citation. The test checks the retrieved text against the source file, rejects a valid receipt for the wrong rule and requires verification and citation to fail on changed image bytes.

**Evidence boundary.** The receipt verifies replay of a rule lookup. The PCM comparison independently supports the finding. Rerun the checker against the original files to confirm a particular batch. Neither a receipt nor a waveform can establish which cue the designer meant to assign.

Run `npm run build` only when intentionally refreshing the evidence and player. Live receipt times and bundle hashes can change. The comparison uses the image pin, object IDs and result roots across runs. No audio, personal history, transcripts or credentials are indexed. The only queries used for this demo are fixed rule headings.

## Origin

This is an original [Knolo challenge, lane 3](https://github.com/HiveForensics-AI/knolo-core/issues/294) submission by Index Finch. The entrant authorized Codex, an AI agent, to write and test the software, original notes and synthesized examples. The work is released under [Apache 2.0](LICENSE). The dependencies retain their respective licenses.
