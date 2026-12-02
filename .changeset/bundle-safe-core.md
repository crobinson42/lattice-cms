---
'@latticecms/core': patch
---

Fix: core no longer reads its `package.json` when it loads. A server bundle that inlines core, as Vite's SSR build does with a package it cannot resolve from the app's root, threw `Cannot find module '../package.json'` at load. The tracer still names the package's version.

The README has a new Upgrading section: upgrade core, store-mongo and the cli in one `npm install`, then check for one copy of core with `npm ls @latticecms/core --parseable --all`. In an npm workspace, raising the ranges by hand can leave a copy of core in each workspace. A server bundle that inlines core must also inline every package that imports it, such as store-mongo.
