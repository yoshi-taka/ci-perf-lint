# CI Perf Lint — 30-second English motion graphic

English-only 16:9 film (1920×1080, 30 fps, 30.0 s) generated from `video/ci_perf_lint.blood`
with a Bun-synthesized 120 BPM light bed and frame-synced textures. Five chapters:
README-only change (0–6 s), static analysis (6–10 s), Dockerfile layer order (10–18 s),
SVG URL import (18–24 s), and end card (24–30 s). All findings shown are illustrative examples,
not measured results.

## Files

- Video source: `video/ci_perf_lint.blood` (Bloodshot 0.1.1 / Blood 0.0.23)
- Audio generator: `video/audio/generate-beat.ts` (original synthesis; no samples, plugins, or network)
- Reproduction script: `video/render.sh`
- Fonts: `video/fonts/*.ttf` when present, otherwise fetched into the temporary work directory
- Outputs such as `video/ci-perf-lint.mp4`, `video/audio/ci-perf-lint-beat.wav`, `video/fonts/*.ttf`,
  and QA artifacts are **local, git-untracked outputs**. Do not commit them.

## Requirements

- macOS arm64 (Apple Silicon)
- Bun 1.5.x
- `git`, `curl`, `shasum`
- Optional for `CI_PERF_QA=1`: `ffmpeg` and `ffprobe` (or pass `FFMPEG=` / `FFPROBE=`)

## Regenerate

Run from the repository root. Everything except the final local MP4 happens in a temporary work
directory; nothing is installed into the repo or system.

```sh
# Build + verify (English) + render local video/ci-perf-lint.mp4
bash video/render.sh

# Also decode the MP4 and run Bloodshot QA
CI_PERF_QA=1 bash video/render.sh

# Reuse a temporary work directory and/or choose the local output path
CI_PERF_VIDEO_WORK=/tmp/ci-perf-lint-video \
  CI_PERF_OUT=/tmp/ci-perf-lint.mp4 \
  bash video/render.sh
```

What `render.sh` does:

1. **Audio** — uses `video/audio/ci-perf-lint-beat.wav` as-is when present. If the WAV is missing
   (it is untracked), generates it with
   `bun run video/audio/generate-beat.ts video/audio/ci-perf-lint-beat.wav`.
   Set `CI_PERF_REGEN_AUDIO=1` to force regeneration.
2. **Bloodshot** — fetches `https://github.com/anomalyco/bloodshot.git` at pinned commit
   `d3585dc2473cb2bb86b89c405bec1aa82001fc01` into the temporary work directory and runs
   `./scripts/bloodshot setup` there.
3. **Stage** — copies `ci_perf_lint.blood` and the WAV into the temporary Bloodshot checkout,
   and stages the five fonts (see below).
4. **Verify** — builds `ci_perf_lint`, runs `./target/ci_perf_lint --lint --json`, and requires
   `clean=true` (layout, motion, contrast, audio).
5. **Render** — renders H.264 + AAC 1920×1080 30 fps to the temporary directory and copies it to
   the local output path (default `video/ci-perf-lint.mp4`; untracked).
6. **QA (optional)** — with `CI_PERF_QA=1`, decodes all 900 frames and audio, runs Bloodshot
   picture/audio and A/V cue checks, and writes a contact sheet under `<work>/qa/`.

## Fonts

The film uses five OFL-licensed fonts (SIL Open Font License 1.1):

| File | Family | Upstream path in google/fonts | sha256 |
|---|---|---|---|
| `ZenKakuGothicNew-Regular.ttf` | Zen Kaku Gothic New | `ofl/zenkakugothicnew/` | `b840cd07a67d89cacca44249ae49aa99ee7640eb5ce623be8d8983d6aabac801` |
| `ZenKakuGothicNew-Medium.ttf` | Zen Kaku Gothic New | `ofl/zenkakugothicnew/` | `651a3f7280b7f36262601ee76d8388a8dc4372dcc67aff025a608939a562b525` |
| `ZenKakuGothicNew-Bold.ttf` | Zen Kaku Gothic New | `ofl/zenkakugothicnew/` | `0081cedabc4921982fcd061f845a005664ac7fb642af2dd34b4007bc63ccd235` |
| `IBMPlexMono-Medium.ttf` | IBM Plex Mono | `ofl/ibmplexmono/` | `a9b4c49bb299e05b5f6c481e7fb5e78943d2793249a0c8874ab574a2d1ea6755` |
| `IBMPlexMono-SemiBold.ttf` | IBM Plex Mono | `ofl/ibmplexmono/` | `d3c38e55c78f5b0f28009fddba4834ec503278936a5986032424c9bd2d23aa46` |

`render.sh` behavior:

- If `video/fonts/<file>` exists, that file is used as-is (existing fonts are never deleted).
- If any TTF is missing, it fetches only the missing file into `<work>/fonts/` from the pinned
  `google/fonts` commit `d50d12f162efc7bde4ce60f64b03949c56c9f317`:
  `https://raw.githubusercontent.com/google/fonts/<commit>/ofl/<family>/<file>`
  and verifies the sha256 above before staging. `GOOGLE_FONTS_REF` can override the commit.
- If fetching fails or hashes differ, the script stops with an error. Manual fallback: download
  the same OFL files from the upstream paths above (or the pinned commit), verify sha256, and
  place them in `video/fonts/`. Keep the OFL license texts (`OFL-ZenKakuGothicNew.txt`,
  `OFL-IBMPlexMono.txt`) with them. Both OFL texts also match the pinned commit.

## Notes

- `ci_perf_lint.blood` renders English only; there is no language switch.
- The video is not linked here and should not be committed; outputs are local artifacts.
- The rendered output is written to `CI_PERF_OUT` (default `video/ci-perf-lint.mp4`), which is
  untracked. Verify/QA JSON, decoded frames, and contact sheets stay under the temporary work
  directory.
