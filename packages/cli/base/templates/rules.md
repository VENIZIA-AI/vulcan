# Rules - {{name}}

The base rules ship with VULCAN (`node_modules/@venizia/vulcan/base/rules/`, one file per rule). This
folder holds this project's own rules, one file each: `<group>/<topic>/<ID>.md`, for example
`write/general/W-01.md`. A rule has frontmatter (`id`, `title`, `description`, `group`, `topic`) and a
body that starts with a one-sentence statement. Project IDs are bare (`W-01` or `C10-001`); base IDs carry the
`V-` namespace (`V-W02-001`), so the two never collide; never give a project rule a `V-` ID.

Look rules up with `bun node_modules/.bin/vulcan rules search "<2-5 words>"`.
