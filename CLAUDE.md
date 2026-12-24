# Stick Figure Wars

- `index.html` is a minified build. `world.js` (holes in walls, rubble, solid collisions) is hand-written and separate.
- **After replacing `index.html` with a new build, run `node tools/hook.mjs`**, otherwise all of that disappears from the game. The script finds the right places by itself, can be run twice, and writes nothing if something does not fit.
- Bug to fix in the unminified source: the right wheel angle of a vehicle and its wreck model share the name `wr`, so blowing up a vehicle that has moved throws an error. `tools/hook.mjs` patches this in the build.
- Run `git pull` before pushing: more than one chat works on this repository.
