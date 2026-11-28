---
'@latticecms/admin': minor
---

The admin works with a collection that leaves out some generated operations. Without `find`, its page shows its actions and says it cannot be listed, and a ref to it is an id box. A document has a page when its collection has `get`, `delete` or a method that takes an `id`, and nothing links to one that has none. Edit needs both `get` and `update`. After a create with no `get`, it opens the list, and with no `find` either it says what was created. After a delete with no `find`, it says what was deleted. Without `get`, a method's returned document is shown on the page. A `REFERENCED` refusal names a relation whose parent is not in the catalog.
