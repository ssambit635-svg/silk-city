# Real bow model drop-in (optional)

The game already plays fine with its built-in procedural bow. If you want a
**real 3D bow** (e.g. downloaded from Sketchfab by you):

1. Download a bow model as **GLB** (prefer low-poly, CC0/CC-BY license).
2. Rename the file to `bow.glb` and put it in this folder
   (`public/models/bow.glb`).
3. Commit + push. The game auto-loads it at startup, auto-scales/centers it
   (fits 1.35 m tall at the bow grip position) and replaces the procedural
   bow — hands included if the model has them.

If the file is missing or fails to load, the procedural bow stays — no crash.
Note: the procedural draw animation (limbs bending, string pull) only applies
to the built-in bow; a custom GLB is shown static while the fired arrow is
still a real physics projectile.
