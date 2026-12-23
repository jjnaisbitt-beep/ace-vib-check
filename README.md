# Ace Reliability

Free phone tools for maintenance teams: PM route, vibration check, site map, motor running cost and a condition report, all sharing one list of machines.
Built by Ace Electric Motor & Pump Co. (Stockton, CA), with Ace analysts, shop and field crews behind every reading.

Live site: https://jjnaisbitt-beep.github.io/ace-vib-check/

## Page map

| Path | What it is |
|---|---|
| `/` | Product page |
| `plans/` | Plans and proposed pricing (all prices live in one data object at the top of the page script) |
| `accuracy/` | What a phone can and can't measure |
| `app/` | Home: sites, machines, needs attention list |
| `app/route/` | PM route walk-around |
| `app/vibration/` | Vibration check (USB sensor or phone mic) |
| `app/sitemap/` | Site map with machine pins |
| `app/cost/` | Motor running cost calculator |
| `app/report/` | Printable condition report (site or machine) |
| `app/machine/?id=...` | One machine, every tool's history |
| `app/settings/` | Settings, backup and restore |
| `app/demo/` | Sample plant (made up) |
| `probe/` | 3D printable mic probe files |

## Old addresses that still work

- The root with a `#site=` link forwards to `app/vibration/` with the same link.
- `motor-cost/` forwards to `app/cost/` and keeps `?hp=..&h=..`, so printed QR codes keep working.
- Vibration check data already on a phone moves over by itself the first time the new tools open. The old data is left in place.

## Privacy

- Everything runs on the phone. Sites, machines, readings and photos are stored in the phone's browser.
- Nothing leaves the phone unless the user taps Send to Ace, Share or Export.
- No accounts, no analytics, no third-party scripts.
- Aerial map tiles on the site map come from USGS The National Map (only when the aerial view is open and there is signal).

## Run the tests

Needs Node and jsdom (`NODE_PATH` pointing at a `node_modules` that has jsdom).

```sh
node tests/run-all.js            # every test file
node tests/run-all.js landing    # only files whose name contains "landing"
```

## Publish

1. `node tools/build-sw.mjs` (refreshes the offline file list in `app/sw.js`; `--check` only reports)
2. Commit and push. GitHub Pages serves the branch as is. There is no build step.

All links are relative, so the site also works from a domain root.

## Third-party code

- [Leaflet](https://leafletjs.com) 1.9.4, BSD-2-Clause, in `app/vendor/leaflet/` (license in `LICENSE.txt`).

## References

Standards and sources behind the vibration levels and findings: [REFERENCES.md](REFERENCES.md).

## Contact

Ace Electric Motor & Pump Co. · (209) 464-6428 · https://aceelectricmotor.com
