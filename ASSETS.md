# 3D Models — credits & how to add your own

## Models currently in the game (`public/models/`)

| File | Used for | Source | License |
|------|----------|--------|---------|
| `ferrari.glb` | sport cars + chase getaway car | three.js examples repo (`examples/models/gltf/ferrari.glb`, FBX2glTF) | Example asset via three.js — check upstream terms before any commercial release |
| `xbot.glb` | hero + all pedestrians (idle/walk/run animations) | three.js examples repo (`examples/models/gltf/Xbot.glb`), character by Mixamo | Example asset via three.js |
| `milktruck.glb` | SUV-class traffic | Khronos glTF Sample Models — CesiumMilkTruck | CC BY 4.0 (Cesium) — attribution: Cesium Milk Truck by Cesium |
| `toycar.glb` | kei-class traffic | Khronos glTF Sample Models — ToyCar by Guido Odendahl, materials by Eric Chadwick | CC0 public domain |

Reference screenshots you shared are saved in `reference/`.

Notes:
- Ferrari & Milk Truck have separate wheel nodes, so their wheels **spin
  with speed and the front wheels steer** (test-drive it!). The ToyCar is a
  single merged mesh, so its wheels can't spin separately.
- Sedan, taxi and police cars are still the built-in toon models. The
  loader below swaps any class the moment you add a model for it.

## Apne models lagana bohot easy hai

1. Apni `.glb` files `public/models/` folder me daal do (free models hi use
   karna jinka license commercial/personal use allow kare).
2. `public/models/manifest.json` me naam likh do:

```json
{
  "hero": "meri-character.glb",
  "characters": ["meri-character.glb", "doosri-character.glb"],
  "cars": {
    "sport": "meri-sports-car.glb",
    "sedan": "meri-sedan.glb",
    "suv": "meri-suv.glb",
    "taxi": "meri-taxi.glb",
    "kei": "meri-chhoti-car.glb",
    "police": "meri-police-car.glb"
  },
  "carPool": ["extra-car1.glb", "extra-car2.glb"]
}
```

3. Bas — game khud scale/ground align kar lega, car ke wheels ghumayega,
   character ke walk/run animations chalayega (agar model me clips hon).

Tips for best results:
- **Car facing:** agar car ulta drive kare to us entry ko
  `"sport": { "f": "meri-car.glb", "forward": "-z" }` likh do
  (options: `+z`, `-z`, `+x`, `-x`). Default auto-detect hota hai jab
  wheel nodes ke naam `wheel_fl/fr/rl/rr` type ke hon.
- **Wheels ghumne ke liye:** wheel alag node/mesh hona chahiye jiske naam
  me `wheel`, `tire` ya `tyre` ho (steering wheel ko auto-ignore karta hai).
- **Paint/spray:** body material ka naam `body` ya `paint` rakho to spray
  shop usi ko repaint karega; warna sabse bada panel auto-pick hota hai.
- **Character animations:** clips ke naam `idle`, `walk`, `run` hon to
  perfect; bina clips wale model me game khud limb-swing walk laga deta hai.
- **Police cars:** agar police GLB lagao to light-bar game abhi nahi lagata;
  pehle test karke dekho, zaroorat padi to light-bar attachment add kar denge.
