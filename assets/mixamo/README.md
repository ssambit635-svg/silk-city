# Mixamo player assets

Drop the player's model + animation files in this folder (exact names from
the user's Mixamo export). The game loads them with GLTFLoader/FBXLoader
(`src/player/mixamo.ts`); anything missing is skipped with a console
warning and the procedural samurai remains as fallback.

Expected files:

| File | Used for |
|---|---|
| `character-compressed.glb` | rigged character (skin + skeleton, ~1.8 m) |
| `Fight Idle To Standing Idle.fbx` | idle (standing tail of the clip is looped) |
| `Crouched Walking.fbx` | walk state |
| `Sprint.fbx` | run (slowed) and sprint states |
| `Walking Left Turn.fbx` | turn-in-place left |
| `Running Right Turn.fbx` | turn-in-place right |
| `Running Jump.fbx` | airborne state |
| `Sprinting Forward Roll.fbx` | unused (kept for later) |

Bone names are matched flexibly (Mixamo `mixamorig:*` or plain names), so
the character and clips just need to share the same skeleton names.
Animations should be the **In Place** downloads (no root motion): the game
code owns all movement; clips only pose the body, foot IK locks the feet
to the terrain.
