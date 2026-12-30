# 3D Models — tumhare models lag gaye! 🎉

## Abhi game me jo models chal rahe hain (`public/models/`)

| File | Kahan use hota hai | Tumne diya |
|------|--------------------|------------|
| `goku/source/goku.fbx` + `goku/textures/` | **Hero character** + kuch pedestrians | `drip-goku-reupload.zip` (GitHub main se) |
| `gojo.glb` | Pedestrians (Goku ke saath mix) | `satoru-gojo.zip` ki `.blend` file ko yahin **Blender se GLB me convert** kiya (browser `.blend` nahi chala sakta) |
| `corvette/zr1.usdz` | sport cars + chase getaway car | `Chevrolet_Corvette_ZR1_C7.usdz` (GitHub main se) |
| `corvette/stingray.usdz` | sedan, taxi, police cars | `Corvette_Stingray.usdz` |
| `corvette/prerelease.usdz` | SUV + kei class cars | `chevrolet_corvette_c7_stingray_pre-release.usdz` |

License note: ye tumne upload kiye hue models hain — inka asal license
(tumhare source/sketchfab page) tum hi confirm kar sakte ho. Game me
personal/demo use ke liye theek hain; commercial release se pehle
authors ki terms check kar lena.

Reference screenshots `reference/` folder me hain.

## Walk vs sprint
- Character clips (idle/walk/run) wale models me: walk clip 5 m/s tak,
  uske upar **run clip alag se** bajta hai, aur playback speed bhi
  ground speed ke hisaab se badalti hai — sprint saaf alag dikhega.
- Bina clips wale models (Goku/Gojo) me game bones ko speed-based
  swing deta hai: sprint pe swing tez + bada hota hai.

## Loader kya-kya support karta hai
`.glb`, `.gltf`, `.fbx`, `.obj`, `.usdz/.usda/.usdc` — sab chalega.
`public/models/manifest.json` me naam likhte hi model game me aa jata hai:
auto-scale, zameen pe alignment, car wheels spin + front steer (agar
wheel alag nodes hon), spray-shop repaint (body/paint material ya sabse
bada panel), character animations.

Tips:
- Car ulta chale to entry me `"forward": "-z"` (ya `+x`/`-x`) jod do.
- Agar kisi model ke saath backdrop/floor plane aaye to loader use
  auto-hide karke grounding sahi rakhta hai (wo "udta kaleen" bug fix).
- `.blend` file ho to use pehle Blender me **File → Export → glTF 2.0 (.glb)**
  karke do, ya zip bhej do — main convert kar dunga.
