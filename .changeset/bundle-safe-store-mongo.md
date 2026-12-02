---
'@latticecms/store-mongo': patch
---

Fix: store-mongo no longer reads its `package.json` when it loads. A server bundle that inlines store-mongo, as Vite's SSR build does with a package it cannot resolve from the app's root, threw `Cannot find module '../package.json'` at load. The tracer still names the package's version.

The README says to upgrade store-mongo and core in one `npm install`, as core's README shows.
