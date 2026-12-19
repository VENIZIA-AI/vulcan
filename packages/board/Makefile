# The source runs under its own tsconfig (decorators for IGNIS); a project runs the bundle in dist/, which Bun
# compiles with that tsconfig, because Bun does not apply a package's tsconfig under node_modules. --splitting keeps the
# server, and the framework it imports, in a chunk that only `board serve` loads.
FORMATS := plain
POST_BUILD := bun build src/entry/cli.ts --target bun --packages external --splitting --outdir dist --entry-naming '[name].js'

# The page bundle is built from src/ui by `make board-ui`: its script is minified, and a test holds it to its source.
LINT_IGNORE := board.html

include ../../make/project.mk
