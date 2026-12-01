---
"@n-dx/web": patch
---

The dashboard's Plan page lists Inbox changes above the product areas under the Inbox filter, and changes drag onto areas and stages, or move by each row's **Move to…** menu.

Dropping an Inbox change on an area places it on its best shortlisted capability there through the same rule as rex `place_change`; a failed placement says why and leaves it in the Inbox. A placed change dragged onto another area is re-placed there and taken out of the old one; dragged onto **In progress** it starts, and from In progress onto **Awaiting apply** it finishes. Moves the rules do not allow are refused with the reason and write nothing: Proposed and Ready are set by `rex ready`, and a change that amends a node in its area cannot be carried by a move. **Move to…** does each of these from the keyboard.
