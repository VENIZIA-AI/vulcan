# The source runs under its own tsconfig (decorators for IGNIS); a project runs the bundle in dist/, which Bun
# compiles with that tsconfig, because Bun does not apply a package's tsconfig under node_modules.
FORMATS := plain
POST_BUILD := bun build src/entry/cli.ts --target bun --packages external --outdir dist --entry-naming '[name].js'

include ../../make/project.mk
