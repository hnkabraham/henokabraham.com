# Google Sans

Copyright 2025 The Google Sans Project Authors (github.com/googlefonts/googlesans). Distributed under the included SIL Open Font License 1.1.

These WOFF2 fonts were made from a Google Sans download of my own. They keep the weight (400–700) and optical-size axes, and cover Latin, extended Latin, combining marks, punctuation and symbols. Other scripts fall back to system fonts.

- `google-sans-regular-latin-*` is preloaded, and holds everything the site's own text uses.
- `google-sans-regular-ext-*`, `google-sans-italic-latin-*` and `google-sans-italic-ext-*` load only for text that needs them.
- `google-sans-italic-hello-*` is the one italic word on the site, over the contact form.

To make them again, run `python scripts/prepare-site-fonts.py /path/to/Google_Sans` with `fonttools[woff]` installed, which writes the full fonts to `archive/fonts/`, then `python scripts/subset-fonts.py`, which splits them and prints the `@font-face` rules for `app/globals.css`. Update the preload in `app/layout.tsx` to the new Latin file's name.

# Watch-face fonts

The live watch faces in the On your time section draw with three subsets made by `scripts/prepare-watch-fonts.py`: `watch-labels-*.woff2` and `watch-labels-regular-*.woff2` are Roboto Condensed Bold and Regular, the label fonts the faces use on the watch (`Roboto-Condensed-OFL.txt`), and `watch-numerals-*.woff2` is Barlow Bold, an open stand-in for the watch's own numeral font, Bionic Bold, which is Garmin's and stays on the watch (`Barlow-OFL.txt`). All three are distributed under the SIL Open Font License 1.1 and load only when the section nears the screen.
