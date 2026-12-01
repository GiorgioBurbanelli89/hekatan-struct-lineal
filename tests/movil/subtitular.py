"""Quema los rótulos del vídeo del emulador en una franja negra AÑADIDA debajo de la pantalla (no tapan la app).
   python subtitular.py carteles.json crudo.mp4 salida.mp4      (carteles.json = [{"t": s, "texto": "..."}, ...], "fin": s)
El ffmpeg de la PC no trae drawtext (sin freetype): cada rótulo se dibuja con PIL y se superpone con overlay+enable."""
import json, subprocess, sys, textwrap, os
from PIL import Image, ImageDraw, ImageFont

cart, crudo, salida = sys.argv[1:4]
d = json.load(open(cart, encoding="utf-8")); cs, fin = d["carteles"], d["fin"]
font = ImageFont.truetype("C:/Windows/Fonts/seguisym.ttf", 42)
tmp = os.path.join(os.path.dirname(os.path.abspath(salida)), "subs"); os.makedirs(tmp, exist_ok=True)
ins = ["-i", crudo]; partes = ["[0:v]scale=1080:2400,setsar=1,pad=1080:2620:0:0:black[v0]"]
for i, c in enumerate(cs):
    im = Image.new("RGB", (1080, 220), "black"); dr = ImageDraw.Draw(im)
    lineas = textwrap.wrap(c["texto"], 40); y = 110 - len(lineas) * 27
    for l in lineas:
        dr.text(((1080 - dr.textlength(l, font=font)) / 2, y), l, font=font, fill=(255, 255, 255)); y += 54
    png = os.path.join(tmp, f"c{i}.png"); im.save(png); ins += ["-i", png]
    t1 = cs[i + 1]["t"] if i + 1 < len(cs) else fin + 1
    partes.append(f"[v{i}][{i + 1}:v]overlay=0:2400:enable='between(t,{c['t']:.2f},{t1:.2f})'[v{i + 1}]")
subprocess.run(["ffmpeg", "-y", "-v", "error", *ins, "-filter_complex", ";".join(partes), "-map", f"[v{len(cs)}]",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", "-movflags", "+faststart", salida], check=True)
