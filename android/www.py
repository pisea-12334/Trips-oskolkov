#!/usr/bin/env python3
"""Собирает из файлов сайта папку игры для приложения: всё лежит внутри, с сайта ничего не грузится."""
import re, shutil, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else root / 'android/app/src/main/assets/www')
app = sys.argv[2] if len(sys.argv) > 2 else 'android'
shutil.rmtree(out, ignore_errors=True); (out / 'fonts').mkdir(parents=True)
s = (root / 'index.html').read_text('utf-8')
def cut(rx, to='', n=1):
    global s
    s, k = re.subn(rx, lambda m: to, s)
    if k < n: sys.exit('не нашёл в index.html: ' + rx)
cut(r'<link[^>]+(manifest|apple-touch-icon|rel="icon")[^>]*>')
cut(r'<meta (property="og:|name="twitter:|name="claude:|name="mobile-web-app|name="apple-mobile)[^>]*>')
cut(r'<link[^>]+fonts\.googleapis[^>]*>', '<link rel="stylesheet" href="fonts.css">')
cut(r'(?<=content="width=device-width,initial-scale=1)(?=,maximum-scale)', ',viewport-fit=cover')
cut(r'<script src="peerjs\.min\.js"></script>\s*', '<script>window.APP=%r;window.RELAYS=[]</script>\n' % app)
# вырез камеры и скругления экрана
s = s.replace('</style>', 'body #hud{top:env(safe-area-inset-top,0px);left:env(safe-area-inset-left,0px);right:env(safe-area-inset-right,0px);bottom:env(safe-area-inset-bottom,0px)}body #title{padding-top:env(safe-area-inset-top,0px)}</style>', 1)
(out / 'index.html').write_text(s, 'utf-8')
if re.search(r'(src|href)="https?://(?!pisea)', s): sys.exit('осталась внешняя ссылка на файл')
for f in ('net.js', 'three.min.js', 'icon.png'): shutil.copy(root / f, out / f)
R = {'cyrillic': 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116', 'latin': 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215'}
css = ''
for f in sorted((root / 'android/fonts').glob('*.woff2')):
    fam, sub, w = re.match(r'(.+)-(cyrillic|latin)-(\d+)-normal', f.name).groups()
    shutil.copy(f, out / 'fonts' / f.name)
    css += "@font-face{font-family:'%s';font-weight:%s;font-display:swap;src:url(fonts/%s) format('woff2');unicode-range:%s}\n" % ({'rubik': 'Rubik', 'yeseva-one': 'Yeseva One'}[fam], w, f.name, R[sub])
(out / 'fonts.css').write_text(css)
print('готово:', sum(f.stat().st_size for f in out.rglob('*') if f.is_file()) // 1024, 'КБ')
