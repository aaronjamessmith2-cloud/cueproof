# Replay a decision

Start with [report.json](report.json) to find the rule, query, object ID and receipt for each example. For a given result, the `.receipt.json` file contains the portable replay bundle, `.verify.json` records verification and `.cite.json` binds the citation to the bundle and image.

Run `npm test` from the repository root after installing the pinned dependencies. This checks the evidence against a fresh build. To check an actual batch of audio, use the [WAV checker](../README.md#check-your-own-cuts) separately.
