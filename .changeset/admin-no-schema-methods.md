---
'@latticecms/admin': patch
---

A method whose input has no JSON Schema, such as one that takes a file or a `z.date()`, is no longer shown. The admin cannot build a form for it, so a required field could not be sent. This also hides such a method when all its fields are optional, though it could be called with no input.
