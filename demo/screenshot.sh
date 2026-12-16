#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."

src=demo/original.png
regions='roundrectangle 120,288 2030,480 16,16 roundrectangle 120,498 2030,725 16,16'
size=$(magick identify -format '%wx%h' "$src")

magick "$src" -channel RGB -evaluate multiply 0.61 +channel -depth 8 \
  "$src" \( -size "$size" xc:black -fill white -draw "$regions" -alpha off -depth 8 \) -composite \
  -fill 'rgba(107,159,255,0.07)' -stroke '#84b3ff' -strokewidth 3 -draw "$regions" \
  \( -clone 0 -crop 0x750+0+0 +repage -chop 330x0+1640+0 +repage \) \
  \( -clone 0 -crop 0x0+0+1224 +repage -chop 330x0+1000+0 +repage \) \
  -delete 0 -append -strip -define png:exclude-chunk=all screenshot.png
