# PTirc Webchat

The public webchat of the [PTirc] IRC network, a config-driven fork of
[Cirrus] (itself a fork of [gamja]). It connects straight to the ircd over
WebSocket: no bouncer needed.

> **Developed with AI assistance** (Claude). Changes are reviewed and tested by
> a human before release.
>
> **Not affiliated with or endorsed by the gamja, soju or Cirrus projects.**
> Report problems here.

## What it adds to Cirrus

Everything is set in `config.json` (start from `config.example.json`), see
[doc/config-file.md]:

- `connect`: TheLounge-style guest form: nick (`PTirc-????` → random digits),
  editable channels, no auth or SASL PLAIN, privacy/terms agreement.
- `branding`: name, logo (light/dark), favicon, accent colour, links.
- `settings`: network-wide defaults for the Settings dialog; users' own
  changes still win.
- `radio`: sidebar radio player with Icecast/AzuraCast/JSON now-playing.
- `upload`: file uploads to a plain multipart file host (single_php_filehost)
  when the server has no soju FILEHOST.

soju-only UI (network management, bouncer uploads) hides itself on a plain ircd.

## Build & deploy

    make        # = npm ci --no-audit --no-fund && npm run build
    cp config.example.json dist/config.json   # then edit
    cp -r img dist/

Serve `dist/` with any web server.

## License

AGPLv3, see [LICENSE].

    Copyright (C) 2026 The Cirrus Contributors

[PTirc]: https://ptirc.org
[Cirrus]: https://github.com/TehPeGaSuS/cirrus
[gamja]: https://codeberg.org/emersion/gamja
[doc/config-file.md]: doc/config-file.md
[LICENSE]: LICENSE
