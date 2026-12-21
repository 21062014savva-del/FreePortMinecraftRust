#!/usr/bin/env python3
"""Генерация дефолтного скина 64x64 ( Steve-подобный ) для FreePort Launcher."""
from PIL import Image

SKIN = (200, 160, 120, 255)
SKIN_DARK = (180, 140, 102, 255)
HAIR = (58, 40, 30, 255)
SHIRT = (0, 165, 165, 255)
SHIRT_DARK = (0, 140, 140, 255)
PANTS = (58, 58, 160, 255)
SHOE = (70, 70, 76, 255)
EYE_W = (245, 245, 245, 255)
EYE_B = (70, 105, 190, 255)

img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
px = img.load()


def rect(x, y, w, h, color):
    for yy in range(y, y + h):
        for xx in range(x, x + w):
            if 0 <= xx < 64 and 0 <= yy < 64:
                px[xx, yy] = color


# ---------- Голова (0,0)-(32,24) ----------
rect(8, 0, 8, 8, HAIR)     # top
rect(16, 0, 8, 8, SKIN)    # bottom
rect(0, 0, 8, 8, HAIR)     # запас (не используется)
rect(24, 0, 8, 8, HAIR)    # запас

rect(0, 8, 8, 8, SKIN)     # right
rect(0, 8, 8, 3, HAIR)
rect(8, 8, 8, 8, SKIN)     # front
rect(8, 8, 8, 2, HAIR)     # челка
rect(16, 8, 8, 8, SKIN)    # left
rect(16, 8, 8, 3, HAIR)
rect(24, 8, 8, 8, HAIR)    # back

# глаза (front: 8,8 -> локальные координаты)
rect(10, 12, 1, 2, EYE_W)
rect(11, 12, 1, 2, EYE_B)
rect(13, 12, 1, 2, EYE_B)
rect(14, 12, 1, 2, EYE_W)
# рот
rect(10, 15, 4, 1, SKIN_DARK)

# ---------- Торс (16,16)-(40,32) ----------
rect(20, 16, 8, 4, SHIRT)   # top
rect(28, 16, 8, 4, SHIRT)   # bottom
rect(16, 20, 4, 12, SHIRT)  # right
rect(20, 20, 8, 12, SHIRT)  # front
rect(23, 20, 2, 2, SKIN)    # вырез
rect(28, 20, 4, 12, SHIRT)  # left
rect(32, 20, 8, 12, SHIRT)  # back

# ---------- Правая рука (40,16)-(56,32) ----------
rect(44, 16, 4, 4, SHIRT)
rect(48, 16, 4, 4, SKIN)
for x in (40, 44, 48, 52):
    rect(x, 20, 4, 4, SHIRT)
    rect(x, 24, 4, 8, SKIN)

# ---------- Левая рука (32,48)-(48,64) ----------
rect(36, 48, 4, 4, SHIRT)
rect(40, 48, 4, 4, SKIN)
for x in (32, 36, 40, 44):
    rect(x, 52, 4, 4, SHIRT)
    rect(x, 56, 4, 8, SKIN)

# ---------- Правая нога (0,16)-(16,32) ----------
rect(4, 16, 4, 4, PANTS)
rect(8, 16, 4, 4, SHOE)
for x in (0, 4, 8, 12):
    rect(x, 20, 4, 10, PANTS)
    rect(x, 30, 4, 2, SHOE)

# ---------- Левая нога (16,48)-(32,64) ----------
rect(20, 48, 4, 4, PANTS)
rect(24, 48, 4, 4, SHOE)
for x in (16, 20, 24, 28):
    rect(x, 52, 4, 10, PANTS)
    rect(x, 62, 4, 2, SHOE)

import os

out = os.path.join(os.path.dirname(__file__), "..", "public", "assets", "default-skin.png")
os.makedirs(os.path.dirname(out), exist_ok=True)
img.save(out)
print("saved:", os.path.abspath(out))
