# Repository tooling 0.0.9

The daily `Standard update` workflow works again in repositories that use `@williecubed/brand`.

- `cube self-update` moves only the packages this repository publishes. It used to move every
  `@williecubed/*` package, so it asked for a `brand` version that doesn't exist and failed.

A repository on 0.0.8 or older that uses `brand` can't open this update itself, because its
installed version still has the bug. Move its standard packages to 0.0.9 by hand once.
