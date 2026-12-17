# Runs its arguments as a command, then `:` so sh never execs the command in
# its own place: the leaf stays a child of a shell. See preload.mjs.
"$@"
:
