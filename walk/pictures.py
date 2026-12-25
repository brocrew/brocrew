# Made-up garden pictures: a photo, a tall one, a very large one, one with see-through parts, a turned photo, webp. usage: pictures.py <folder>
import sys, os
from PIL import Image, ImageDraw
d = sys.argv[1]; os.makedirs(d, exist_ok=True)
def bed(w, h, mode='RGB'):
    i = Image.new(mode, (w, h), (156, 198, 230) + ((0,) if mode == 'RGBA' else ())); p = ImageDraw.Draw(i); u = min(w, h)
    p.rectangle([0, h * .45, w, h], fill=(111, 156, 79)); p.polygon([(w * .24, h * .6), (w * .76, h * .6), (w * .9, h * .9), (w * .1, h * .9)], fill=(106, 74, 47))
    p.ellipse([w * .8, h * .08, w * .8 + u * .16, h * .08 + u * .16], fill=(255, 224, 138))
    for r in range(2):
        for c in range(5): x, y, s = w * (.25 + .12 * c), h * (.65 + .14 * r), u * (.03 + .01 * r); p.ellipse([x - s, y - s, x + s, y + s], fill=(63, 125, 58))
    return i
def grain(i, amount):
    n = Image.frombytes('L', (i.width // 2, i.height // 2), os.urandom((i.width // 2) * (i.height // 2))).resize(i.size); return Image.blend(i, Image.merge('RGB', (n, n, n)), amount)
j = lambda n: os.path.join(d, n)
grain(bed(4032, 3024), .12).save(j('garden-photo.jpg'), quality=88)
bed(1170, 5200).save(j('tall-list.png'))
grain(bed(9504, 6336), .15).save(j('very-large.jpg'), quality=92)
bed(1400, 900, 'RGBA').save(j('see-through.png')); bed(1600, 1000).save(j('bed.webp'), quality=80)
e = Image.Exif(); e[0x0112] = 6; bed(4000, 3000).save(j('turned-photo.jpg'), quality=85, exif=e)
bed(3000, 700).save(j('wide.png')); open(j('seed-list.pdf'), 'wb').write(b'%PDF-1.4 made up'); open(j('a file with quite a long name about the spring beds.txt'), 'w').write('made up')
for n in sorted(os.listdir(d)): print(n, os.path.getsize(j(n)))
