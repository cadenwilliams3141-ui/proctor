"""Materials. Names the app reads are kept from the model this replaces:
AnatomyScene treats `glass`, `light_*` and `mirror` as see-through or glowing
and keeps them out of the shadow pass."""

import blender as B


def define_all() -> None:
    d = B.define
    # Livery: a dark blue-grey body with white stripes over the top, a classic
    # pony-car look that names no maker. Strong enough to read on the app's
    # dark ground, and the parts the app lights in its own colours sit apart
    # from it.
    d("paint", (0.018, 0.055, 0.30), roughness=0.3, coat=1.0)
    d("paint_accent", (0.86, 0.87, 0.88), roughness=0.32, coat=1.0)
    d("carbon", (0.035, 0.037, 0.042), roughness=0.38, coat=0.6)
    d("plastic", (0.05, 0.052, 0.056), roughness=0.7)
    d("glass", (0.03, 0.05, 0.07), roughness=0.05, alpha=0.38)
    d("mirror", (0.55, 0.6, 0.65), metallic=1.0, roughness=0.05)
    d("light_white", (0.9, 0.93, 1.0), roughness=0.1, emission=(0.8, 0.86, 1.0), strength=1.0)
    d("light_red", (0.6, 0.02, 0.02), roughness=0.2, emission=(0.9, 0.015, 0.01), strength=1.0)
    d("light_lens", (0.12, 0.13, 0.15), roughness=0.05, alpha=0.55)
    d("mesh", (0.02, 0.02, 0.022), metallic=0.4, roughness=0.6)
    d("tyre", (0.03, 0.03, 0.032), roughness=0.85)
    d("rim", (0.32, 0.33, 0.35), metallic=0.85, roughness=0.32)
    d("titanium", (0.62, 0.58, 0.52), metallic=1.0, roughness=0.3)
    d("brake_disc", (0.34, 0.34, 0.35), metallic=0.9, roughness=0.45)
    d("caliper", (0.85, 0.08, 0.06), roughness=0.35, coat=0.5)
    d("metal", (0.55, 0.56, 0.58), metallic=1.0, roughness=0.35)
    d("metal_dark", (0.16, 0.165, 0.18), metallic=0.8, roughness=0.45)
    d("spring", (0.9, 0.72, 0.12), metallic=0.6, roughness=0.35)
    d("engine", (0.22, 0.225, 0.24), metallic=0.7, roughness=0.5)
    d("engine_cover", (0.08, 0.085, 0.09), metallic=0.3, roughness=0.45)
    d("exhaust", (0.24, 0.23, 0.23), metallic=0.9, roughness=0.45)
    d("radiator", (0.18, 0.19, 0.2), metallic=0.8, roughness=0.6)
    d("hose", (0.06, 0.06, 0.065), roughness=0.6)
    d("cage", (0.72, 0.73, 0.75), metallic=0.9, roughness=0.35)
    d("fabric", (0.06, 0.06, 0.065), roughness=0.9)
    d("fuel", (0.75, 0.42, 0.05), roughness=0.5)
    d("plank", (0.42, 0.33, 0.2), roughness=0.7)
    d("display", (0.02, 0.03, 0.04), roughness=0.1, emission=(0.1, 0.5, 0.9), strength=0.6)
