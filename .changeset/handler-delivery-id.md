---
'@latticecms/core': patch
---

Docs only. The README and the agent skill said that an outbox event's id cannot reach its handler. It can: the app's subscriber passes it as a second argument, and the handler declares it as optional, `handle(event, delivery?: { id: string })`. An id from the event's own data is still the first choice.
