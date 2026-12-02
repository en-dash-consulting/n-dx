---
"@n-dx/rex": patch
"@n-dx/web": patch
---

`rex update`, MCP `edit_item` and `update_task_status`, and the dashboard refuse a title change or a reopen that would give an item the name of another open item.

The name an item shows is its short title, else its title, and it is unique among open items. Until now only a new short title was checked. Now a new title on an item with no short title, a new title given without a short title (which drops the stored one), a cleared short title, and a reopen (completed or cancelled back to an open status) are checked too, and refused with an error naming the other item. To reopen such an item, give it a new short title first or in the same update (`rex update <id> --status=pending --force --short-title=<name>`). An update that keeps the item's name is not checked, so re-saving it still works where a duplicate already exists. The dashboard's bulk status change refuses the clashing ids one by one.
