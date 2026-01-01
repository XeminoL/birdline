import math
from pathlib import Path

OUT = Path(__file__).parent.parent / "gallery" / "side.svg"
G, VT = 9.81, 6.8
W, H = 820, 330
GROUND = 262
SCALE = 42
X0 = 150
def px(x, z): return (X0 + x * SCALE, GROUND - z * SCALE)
s = [12.0, 2.7, -24.0, 12.0]
pts = []
t, dt = 0.0, 0.002
while s[1] >= 0:
    pts.append((t, s[0], s[1]))
    v = math.hypot(s[2], s[3]); k = G / VT**2
    s = [s[0] + s[2]*dt, s[1] + s[3]*dt, s[2] - k*v*s[2]*dt, s[3] + (-G - k*v*s[3])*dt]
    t += dt
land_t, land_x = t, s[0]
seen_until = land_t - 0.45
seen = [p for p in pts if p[0] <= seen_until]
dots = [p for i, p in enumerate(seen) if i % 50 == 0][1:]
rest = [p for p in pts if p[0] >= seen_until]
cam = px(-2.6, 1.7)
def path(ps): return " ".join(f"{'M' if i == 0 else 'L'}{px(x,z)[0]:.1f},{px(x,z)[1]:.1f}" for i, (_, x, z) in enumerate(ps))
ink, paper, court, shuttle, soft = "#1d2a24", "#efeadf", "#2f6f55", "#d98e12", "#8a8f86"
o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="Trebuchet MS, sans-serif" font-size="15" fill="{ink}">',
     f'<rect width="{W}" height="{H}" fill="{paper}"/>']
o.append(f'<path d="M20,{GROUND} L{W-20},{GROUND}" stroke="{ink}" stroke-width="2"/>')
a, b = px(0, 0), px(13.4, 0)
o.append(f'<path d="M{a[0]},{GROUND} L{b[0]},{GROUND}" stroke="{court}" stroke-width="7"/>')
n0, n1 = px(6.7, 0), px(6.7, 1.55)
o.append(f'<path d="M{n0[0]},{n0[1]} L{n1[0]},{n1[1]}" stroke="{ink}" stroke-width="3"/>')
for (_, x, z) in dots:
    q = px(x, z)
    o.append(f'<path d="M{cam[0]:.1f},{cam[1]:.1f} L{q[0]:.1f},{q[1]:.1f}" stroke="{soft}" stroke-width="1" stroke-dasharray="2 4"/>')
o.append(f'<path d="{path(seen)}" fill="none" stroke="{shuttle}" stroke-width="2.5"/>')
o.append(f'<path d="{path(rest)}" fill="none" stroke="{shuttle}" stroke-width="2.5" stroke-dasharray="7 6"/>')
for (_, x, z) in dots:
    q = px(x, z)
    o.append(f'<circle cx="{q[0]:.1f}" cy="{q[1]:.1f}" r="4.5" fill="{shuttle}"/>')
L = px(land_x, 0)
o.append(f'<ellipse cx="{L[0]:.1f}" cy="{GROUND}" rx="26" ry="6" fill="{shuttle}" fill-opacity="0.25" stroke="{shuttle}" stroke-width="2"/>')
bx = px(0, 0)[0]
o.append(f'<path d="M{bx},{GROUND-26} L{bx},{GROUND+26}" stroke="{ink}" stroke-width="2"/>')
o.append(f'<rect x="{cam[0]-9:.1f}" y="{cam[1]-15:.1f}" width="18" height="30" rx="4" fill="{ink}"/>')
o.append(f'<path d="M{cam[0]:.1f},{cam[1]+15:.1f} L{cam[0]-14:.1f},{GROUND} M{cam[0]:.1f},{cam[1]+15:.1f} L{cam[0]+14:.1f},{GROUND}" stroke="{ink}" stroke-width="1.5"/>')
top = max(seen, key=lambda p: p[2]); tp = px(top[1], top[2])
mid = rest[len(rest)//2]; mp = px(mid[1], mid[2])
def label(x, y, text, anchor="start"): o.append(f'<text x="{x:.0f}" y="{y:.0f}" text-anchor="{anchor}">{text}</text>')
label(cam[0], cam[1]-26, "the phone", "middle")
label(tp[0]+24, tp[1]-16, "dots: what the camera saw")
label(mp[0]+30, mp[1]-24, "dashes: worked out from")
label(mp[0]+30, mp[1]-6, "gravity and air drag")
label(L[0], GROUND+32, "where it lands, give or take", "start")
label(bx, GROUND+48, "the line", "middle")
label(n1[0], GROUND+22, "net", "middle")
o.append("</svg>")
open(OUT, "w", encoding="utf-8", newline="\n").write("\n".join(o))
print(f"{OUT.name} lands {land_x:.2f} m after {land_t:.2f} s, {len(dots)} dots")