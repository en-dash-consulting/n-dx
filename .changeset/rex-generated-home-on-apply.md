---
"@n-dx/rex": patch
---

Applying a change that has no target now creates a home for it: a capability, and an area when needed. Before, apply failed with `change-has-target` when the product layer was empty or nothing on it fitted.

This applies to the dashboard's Apply, `apply_change` and `rex change apply`, for an unplaced change that amends and touches nothing and is not a spike. When rex's placement rules rank no product node as a strong or possible match, apply adds a capability named after the change. Its statement comes from the change's summary or intent, and its capability criteria from the acceptance criteria of the change and its tasks. The capability goes under an area named after the containing change, or the project (the PRD title). A live area with that title is reused; otherwise one is created at the product root. Both are recorded on the change as `added` amendments and written by the apply. Their ids are derived from the change's id, so a preview and the apply that follows it name the same nodes.

When a strong or possible match does exist, apply refuses and names that node and the `rex change place` command that places the change on it, instead of adding a duplicate requirement. Stored amendments may now add an area, but `add_item`'s `amends` and placement proposals still offer only a capability or a constraint.
