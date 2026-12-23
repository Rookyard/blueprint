# __title__

A Roblox place with a baseplate and a pad. Every step on the pad gives a point, and every fifth gives
ten. It needs Roblox Studio and Rojo (https://rojo.space), with Rojo's plugin in Studio.

1. `rojo serve` starts sending these files.
2. Open a new, empty place in Studio and press Connect in the Rojo plugin.
3. Press Play and walk over the pad.

The test runs by itself when you press Play in Studio, and says so in the Output window.

`src/shared/Points.luau` knows the rules, `src/server/Main.server.luau` keeps the score.
