Browser checks for the artifact build (Playwright + Chromium from /tmp/pw).
  node tools/build-artifact.mjs
  cd /home/user/ace-app-preview && python3 -m http.server 8660 &   (direct)
  python3 -m http.server 8661 &                                     (same build, framed: cross-origin, storage throws)
  cd /tmp/wt/pack-test/host && python3 -m http.server 8662 &      (host pages with the sandboxed iframe; lib.js writes them)
  cd tools/artifact/test
  node walk.js A-direct-fake 0 fake 390 844              real (fake) mic, top level
  HOSTPAGE=nomodals.html FAKECLAUDE=1 node walk.js B 1 deny 390 844   framed like the viewer, mic refused, fake downloads capability
  node extra.js     "Not now" path, and data kept while moving between pages in the frame
  FAKECLAUDE=1 node zip.js   Download the data through the downloads capability
  node reload.js   what a reload keeps: frame reload (kept, window.name), host reload (gone: the "nothing is kept" note shows), direct (kept)
  HOSTPAGE=nomodals.html node sample.js   mic refused: a route sample reading is kept as vib.sample and marked; the check's sample says SAMPLE
Screenshots go to /tmp/sc-shots/pack/.
