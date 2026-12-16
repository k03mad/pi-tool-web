# Demo

Run `./demo/run.sh` from the repository root with [Pi](https://pi.dev) on your PATH and dependencies installed. Press `Ctrl+D` in the empty editor to exit.

The demo replays a fictional session in an isolated profile. It uses the extension’s own renderers with sample provider attempts, timings and cache hits. It does not search the web, clone a repository or contact a model.

## Screenshot

Run `./demo/screenshot.sh` with ImageMagick 7 to rebuild `screenshot.png` from `demo/original.png`. The script trims unused space and highlights both tool results. The blue outlines and dimming are not part of Pi. If you replace the original, remove private data and metadata first and adjust `regions` and `-chop` to fit the new capture.
