---
status: accepted
strength: lock
date: 2026-12-04
revisit: An app needs a fix on an older major, or a major release comes more than about twice a year.
---

# 0058. After 1.0, Lattice follows semver

## Decision

- **This takes effect when core and store-mongo publish 1.0.0.** Until then, [0039](0039-before-1-0-a-breaking-change-is-a-minor-release-with-a-migration.md) applies. The 1.0 release marks 0039 superseded by this record.
- **It covers core and store-mongo.** The cli and the admin stay on 0.x, where a breaking change is a minor whose changeset starts with **Breaking**, as under 0039.
- **What is public is what each README's "Stability" section lists.** A change to anything else is not breaking. Architecture's "Known limits" are not promises, so fixing one is a patch or a minor unless it changes something in "Stability".
- **A breaking change is a major release.** A minor adds. A patch fixes. The one exception is the runtime windows below.
- **These are breaking:** a new generated operation, field or collection name that Lattice has not reserved; a change to data on disk that a 1.x release could not read; dropping a supported major of hexok, ts-pf, mongodb, Zod, `@hexok/logger` or `@opentelemetry/api`.
- **TypeScript and Node have support windows.** 1.x supports TypeScript from the oldest version CI checks, today 5.9, through the repository's own, today 6. A version leaves the window about two years after its release. It supports Node 22.11 or later on a release line in active or maintenance LTS. Dropping a TypeScript version that has left the window, or a Node line after its end of life (Node 22: April 2027), is a minor whose changeset starts with **Breaking**: the one exception to breaking changes being majors. Supporting a new TypeScript version or Node line is a minor.
- **These are minors:** a new error code (a switch over codes needs a default), a new reserved name put to use, and support for a new major of a dependency.
- **Batch breaking changes.** Each waits as an issue with its migration note, and is written when its major is planned as a phase. One major ships at a time.
- **The fix is still the refactor.** No shim ships to avoid a major.
- **Deprecate within a major when the new API can sit beside the old one.** The old API calls the new one and keeps no logic of its own. "Stability" lists each deprecation and the major that removes it.
- **Lattice fixes forward.** No backports to an older major unless an app asks for a security fix.

## Why

Two apps will depend on 1.0 in production. Under 0039, an app chose when to take a breaking minor because a caret range on 0.x stops at the minor. After 1.0, a caret range takes every minor, so a break in a minor reaches apps without their choosing. The runtime windows are the exception because they are published ahead of time: an app knows when its TypeScript or Node will leave the window, and upgrades its toolchain when it chooses.

## Rejected

- **Keep 0039 after 1.0.** A caret range would take breaking minors.
- **No deprecations, as 0039 had.** After 1.0, a removal costs a major. A deprecation that calls the new API keeps one code path, and costs less than an early major.
- **Write breaking changes on a long-lived branch.** It drifts from main. An issue with a migration note does not.
- **A new error code is a major.** Every fix that needs a new refusal would wait for a major.
- **Long-term support for each major.** One maintainer and two apps that upgrade with Lattice.
- **Dropping a TypeScript or Node version is a major.** It ties 1.x to TypeScript 5.9 and Node 22 for its whole life, or forces a major for a toolchain bump that changes no Lattice API. A window, stated up front, tells apps when to upgrade.
