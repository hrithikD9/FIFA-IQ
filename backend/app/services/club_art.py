"""Artwork for the weekly email: four pictures drawn as SVG in a club's colours. Our own drawings, no real player, no club badge."""

import random, math

W, Hh = 1040, 520


def mix(a, b, t):
    a, b = [[int(x[i : i + 2], 16) for i in (1, 3, 5)] for x in (a, b)]
    return "#%02X%02X%02X" % tuple(round(u + (v - u) * t) for u, v in zip(a, b))


def lum(c):
    r = [int(c[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    r = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in r]
    return 0.2126 * r[0] + 0.7152 * r[1] + 0.0722 * r[2]


SK = "#B9795A"
SKD = "#96593F"
HA = "#1C1A22"


def sky(p, s):
    q = p if lum(p) < 0.5 else s
    return mix(q, "#070912", 0.82), mix(q, "#0A0D18", 0.45)


def frame(p, s, body, k):
    a, b = sky(p, s)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {Hh}" preserveAspectRatio="xMidYMid slice" style="display:block;width:100%;height:100%" aria-hidden="true"><defs><linearGradient id="{k}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{a}"></stop><stop offset="1" stop-color="{b}"></stop></linearGradient><radialGradient id="{k}l"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".95"></stop><stop offset=".16" stop-color="#FFFFFF" stop-opacity=".5"></stop><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"></stop></radialGradient></defs><rect width="{W}" height="{Hh}" fill="url(#{k}g)"></rect>{body}</svg>'''


def lights(k, xs, y=70, r=190):
    return "".join(
        f'<circle cx="{x}" cy="{y}" r="{r}" fill="url(#{k}l)" opacity=".75"></circle>'
        + "".join(f'<circle cx="{x - 36 + 24 * i}" cy="{y - 10 + 22 * j}" r="8" fill="#FFFFFF"></circle>' for i in range(4) for j in range(2))
        for x in xs
    )


def crowd(p, s, y0, rows, seed=3, o=1):
    r = random.Random(seed)
    a, b = sky(p, s)
    out = ""
    for j in range(rows):
        y = y0 + j * 30
        sz = 11 + j * 1.6
        for i in range(-1, int(W / 30) + 2):
            x = i * 30 + (15 if j % 2 else 0) + r.uniform(-4, 4)
            c = r.choice([p, s, p, s, mix(p, "#000000", 0.35), mix(s, "#000000", 0.35), mix(b, "#FFFFFF", 0.12)])
            yy = y + r.uniform(-4, 4)
            out += f'<path d="M{x - sz * 1.25:.0f} {yy + sz * 3:.0f}v-{sz * 1.1:.0f}a{sz * 1.25:.0f} {sz:.0f} 0 0 1 {sz * 2.5:.0f} 0v{sz * 1.1:.0f}z" fill="{c}"></path><circle cx="{x:.0f}" cy="{yy:.0f}" r="{sz * 0.72:.1f}" fill="{r.choice([SK, SKD, "#D9A282", "#6E4230"])}"></circle>'
    return f'<g opacity="{o}">{out}</g><rect y="{y0 - 30}" width="{W}" height="{rows * 30 + 70}" fill="{a}" opacity=".6"></rect>'


def confetti(p, s, n, seed=5, ymax=430):
    r = random.Random(seed)
    o = ""
    for i in range(n):
        x, y, t = r.uniform(0, W), r.uniform(0, ymax), r.uniform(0, 180)
        w = r.uniform(8, 17)
        o += f'<rect x="{-w / 2:.1f}" y="{-w / 4:.1f}" width="{w:.1f}" height="{w / 2:.1f}" rx="1.5" transform="translate({x:.0f} {y:.0f}) rotate({t:.0f})" fill="{r.choice([p, s, "#FFFFFF", p, s])}"></rect>'
    return o


def stripes(p, s, x0, x1, n, h=600, y=0):
    w = (x1 - x0) / n
    if PLAIN:
        return f'<rect x="{x0 - 200}" y="{y}" width="{x1 - x0 + 400}" height="{h}" fill="{p}"></rect>'
    return f'<rect x="{x0 - 200}" y="{y}" width="{x1 - x0 + 400}" height="{h}" fill="{p}"></rect>' + "".join(
        f'<rect x="{x0 + w * i:.1f}" y="{y}" width="{w:.1f}" height="{h}" fill="{s}"></rect>' for i in range(1, n, 2)
    )


PLAIN = False  # set by svg(): a plain shirt, without stripes
TWELVE, TWELVE_WIDTH = (
    "M0.258 0V-0.606H0.24L0.146 -0.384H0.012L0.155 -0.7H0.386V0ZM0.454 0V-0.084Q0.454 -0.157 0.478 -0.206Q0.502 -0.254 0.547 -0.285Q0.593 -0.317 0.659 -0.337L0.726 -0.358Q0.763 -0.37 0.788 -0.388Q0.813 -0.405 0.827 -0.43Q0.84 -0.455 0.84 -0.487V-0.491Q0.84 -0.541 0.806 -0.571Q0.772 -0.6 0.713 -0.6Q0.655 -0.6 0.62 -0.569Q0.584 -0.537 0.584 -0.478V-0.46H0.456V-0.476Q0.456 -0.552 0.49 -0.605Q0.524 -0.658 0.583 -0.686Q0.641 -0.714 0.713 -0.714Q0.785 -0.714 0.843 -0.686Q0.901 -0.659 0.935 -0.61Q0.968 -0.56 0.968 -0.493V-0.483Q0.968 -0.416 0.941 -0.37Q0.913 -0.323 0.866 -0.293Q0.819 -0.264 0.759 -0.245L0.695 -0.225Q0.652 -0.212 0.628 -0.197Q0.604 -0.181 0.595 -0.163Q0.585 -0.144 0.585 -0.118V-0.114H0.962V0Z",
    1.0060,
)  # "12" as an outline (Space Grotesk Bold, OFL), 1 unit = the font size: the server has no fonts


def num(t, x, y, size, p, s):
    ink = "#FFFFFF" if (lum(p) < 0.45 if PLAIN else min(lum(p), lum(s)) < 0.35) else "#12141C"
    edge = (
        ""
        if PLAIN
        else f' stroke="{"#12141C" if ink == "#FFFFFF" else "#FFFFFF"}" stroke-opacity=".8" stroke-width="{14 / size:.4f}" paint-order="stroke" stroke-linejoin="round"'
    )
    return f'<path transform="translate({x - TWELVE_WIDTH * size / 2:.1f} {y}) scale({size})" d="{TWELVE}" fill="{ink}"{edge}></path>'


def celebrate(p, s, k="c"):
    sh = mix(p, "#000000", 0.28)
    arm = lambda m: (
        f'''<g transform="{"translate(1040 0) scale(-1 1)" if m else ""}"><path d="M404 306C372 268 344 236 318 206C300 184 298 166 304 142L322 66L366 74L356 142C354 156 358 164 368 174L452 252z" fill="{SK}"></path><path d="M322 66L330 34C334 16 380 16 382 38L384 62C384 78 366 84 346 82z" fill="{SK}"></path><path d="M336 34v22M351 30v24M366 32v22" stroke="{SKD}" stroke-width="4" stroke-linecap="round" fill="none"></path><path d="M318 92l40 8" stroke="{s}" stroke-width="13"></path><path d="M404 330C378 300 356 274 338 252L398 192C424 216 450 236 480 250z" fill="{p}"></path><path d="M338 252L398 192l9 9-60 61z" fill="{s}"></path></g>'''
    )
    body = (
        lights(k, [120, 920])
        + crowd(p, s, 210, 9)
        + confetti(p, s, 70)
        + arm(0)
        + arm(1)
        + f'''<clipPath id="{k}s"><path d="M396 292C420 262 462 246 486 238C500 252 540 252 554 238C578 246 620 262 644 292C656 372 652 450 660 560H380C388 450 384 372 396 292z"></path></clipPath><path d="M488 180h64v66c-14 20-50 20-64 0z" fill="{SKD}"></path><g clip-path="url(#{k}s)">{stripes(p, s, 394, 646, 7)}<path d="M380 270C410 380 404 470 398 560H340V260z" fill="#000" opacity=".2"></path><path d="M660 270C630 380 636 470 642 560H700V260z" fill="#000" opacity=".2"></path></g><path d="M486 238C500 254 540 254 554 238" fill="none" stroke="{sh}" stroke-width="9" stroke-linecap="round"></path>{num("12", 518, 446, 150, p, s)}
<ellipse cx="471" cy="152" rx="9" ry="16" fill="{SK}"></ellipse><ellipse cx="569" cy="152" rx="9" ry="16" fill="{SK}"></ellipse><path d="M473 150C470 96 492 78 520 78S570 96 567 150C565 186 548 208 520 208S475 186 473 150z" fill="{HA}"></path>'''
    )
    return frame(p, s, body, k)


def ball(x, y, r):
    pts = lambda a, d, rr: " ".join(
        f"{x + math.cos(math.radians(a + i * 72)) * rr + d[0]:.1f},{y + math.sin(math.radians(a + i * 72)) * rr + d[1]:.1f}" for i in range(5)
    )
    o = f'<clipPath id="bc{x}"><circle cx="{x}" cy="{y}" r="{r}"></circle></clipPath><circle cx="{x}" cy="{y}" r="{r}" fill="#FFFFFF"></circle><g clip-path="url(#bc{x})"><polygon points="{pts(-90, (0, 0), r * 0.34)}" fill="#171A24"></polygon>'
    for i in range(5):
        a = math.radians(-90 + i * 72)
        o += f'<path d="M{x + math.cos(a) * r * 0.34:.1f} {y + math.sin(a) * r * 0.34:.1f}L{x + math.cos(a) * r * 0.7:.1f} {y + math.sin(a) * r * 0.7:.1f}" stroke="#171A24" stroke-width="{r * 0.045:.1f}"></path><polygon points="{pts(-90 + i * 72 + 180, (math.cos(a) * r * 0.98, math.sin(a) * r * 0.98), r * 0.3)}" fill="#171A24"></polygon>'
    return o + f'<path d="M{x - r} {y}A{r} {r} 0 0 0 {x + r} {y}A{r * 1.05} {r * 0.72} 0 0 1 {x - r} {y}z" fill="#0A0D18" opacity=".18"></path></g>'


def strike(p, s, k="k"):
    r = random.Random(9)
    g = "#1E6B3E"
    tuft = "".join(
        f'<path d="M{x} 440l{r.uniform(-9, 9):.0f} -{r.uniform(12, 30):.0f} 9 {r.uniform(12, 30):.0f}z" fill="{mix(g, "#FFFFFF", r.uniform(0, 0.12))}"></path>'
        for x in range(-10, 1050, 13)
    )
    spray = "".join(
        f'<path d="M0 0l5 -{l:.0f} 5 {l:.0f}z" transform="translate({x:.0f} {y:.0f}) rotate({a:.0f})" fill="{mix(g, "#FFFFFF", 0.18)}"></path>'
        for x, y, a, l in [(r.uniform(430, 700), r.uniform(290, 440), r.uniform(20, 110), r.uniform(12, 30)) for _ in range(26)]
    )
    speed = "".join(
        f'<path d="M{x} {y}h{w}" stroke="#FFFFFF" stroke-width="{t}" stroke-linecap="round" opacity="{o}"></path>'
        for x, y, w, t, o in [(560, 196, 120, 6, 0.5), (520, 240, 130, 9, 0.35), (570, 284, 90, 6, 0.45), (600, 330, 70, 5, 0.3)]
    )
    leg = f'''<g transform="translate(-26 -4)"><path d="M150 -20L330 -20C348 60 366 120 388 176L262 236C222 160 180 70 150 -20z" fill="{SK}"></path><path d="M150 -20L200 -20C230 70 262 150 300 218L262 236C222 160 180 70 150 -20z" fill="{SKD}" opacity=".55"></path><clipPath id="{k}k"><path d="M250 152L378 92C402 176 424 238 462 296L364 372C316 310 280 236 250 152z"></path></clipPath><g clip-path="url(#{k}k)"><rect x="200" y="60" width="320" height="340" fill="{p}"></rect><g transform="rotate(-25 330 200)"><rect x="180" y="118" width="340" height="30" fill="{s}"></rect><rect x="180" y="176" width="340" height="30" fill="{s}"></rect></g><path d="M250 152C280 236 316 310 364 372L392 350C344 290 310 220 284 136z" fill="#000" opacity=".2"></path></g>
<path d="M352 352C360 320 402 282 440 274C478 296 520 308 566 312C612 316 640 338 640 366C640 384 626 392 602 394L420 404C378 404 344 390 352 352z" fill="#F5F7FC"></path><path d="M352 352C346 390 378 404 420 404L602 394C626 392 640 384 640 366C600 376 470 384 352 352z" fill="#C9D0DF"></path><path d="M446 300l24 34M474 310l22 30M502 317l20 28" stroke="#171A24" stroke-width="7" stroke-linecap="round"></path><path d="M392 330C420 356 470 362 520 352L506 374C460 380 410 372 380 350z" fill="{p if lum(p) < 0.7 else s}"></path><g fill="#171A24"><path d="M392 402h24l-4 20h-16zM440 404h24l-4 20h-16zM540 398h24l-4 20h-16zM588 395h24l-4 20h-16z"></path></g></g>'''
    body = (
        lights(k, [880], 80, 230)
        + crowd(p, s, 170, 8, 4, 0.8)
        + f'<rect y="400" width="{W}" height="130" fill="{g}"></rect><path d="M0 478H{W}" stroke="#FFFFFF" stroke-width="10" opacity=".85"></path>'
        + tuft
        + speed
        + ball(770, 262, 92)
        + leg
        + spray
    )
    return frame(p, s, body, k)


def fans(p, s, k="f"):
    def fan(x, y, z, c, sk, h):
        sw = "".join(f'<rect x="{-150 + i * 50}" y="-216" width="25" height="46" fill="{s}"></rect>' for i in range(6))
        fr = "".join(
            f'<path d="M{sg * 150} {-212 + j * 9}h{sg * 16}" stroke="{p if j % 2 else s}" stroke-width="4"></path>' for sg in (-1, 1) for j in range(5)
        )
        arms = "".join(
            f'<path d="M{m * 62} -36C{m * 92} -70 {m * 104} -110 {m * 108} -182" fill="none" stroke="{c}" stroke-width="42" stroke-linecap="round"></path><path d="M{m * 106} -130L{m * 110} -186" stroke="{sk}" stroke-width="32" stroke-linecap="round"></path>'
            for m in (-1, 1)
        )
        hair = f'<path d="M-37 -92C-40 -134 -22 -148 0 -148S40 -134 37 -92C35 -66 20 -52 0 -52S-35 -66 -37 -92z" fill="{h}"></path>'
        return f'<g transform="translate({x} {y}) scale({z})">{arms}<path d="M-92 260C-96 100 -100 10 -70 -22C-44 -42 44 -42 70 -22C100 10 96 100 92 260z" fill="{c}"></path><path d="M-18 -70h36v34c-8 10-28 10-36 0z" fill="{sk}"></path>{hair}<rect x="-150" y="-216" width="300" height="46" rx="3" fill="{p}"></rect>{sw}{fr}<path d="M-150 -180h300v10h-300z" fill="#000" opacity=".16"></path><rect x="88" y="-210" width="38" height="36" rx="15" fill="{sk}"></rect><rect x="-126" y="-210" width="38" height="36" rx="15" fill="{sk}"></rect></g>'

    d = lambda c: mix(c, "#000000", 0.12)
    pitch = f'<path d="M0 300L250 232H790L1040 300V520H0z" fill="#1E6B3E"></path><path d="M0 380L170 330H870L1040 380V450H0z" fill="#FFFFFF" opacity=".045"></path><path d="M0 318L262 240H778L1040 318" fill="none" stroke="#FFFFFF" stroke-width="5" opacity=".7"></path><path d="M0 418C200 392 840 392 1040 418V520H0z" fill="{sky(p, s)[0]}"></path><ellipse cx="520" cy="286" rx="90" ry="20" fill="none" stroke="#FFFFFF" stroke-width="4" opacity=".6"></ellipse>'
    body = (
        lights(k, [150, 890], 60, 200)
        + crowd(p, s, 130, 3, 8, 0.75)
        + pitch
        + confetti(p, s, 40, 2, 250)
        + fan(150, 500, 0.92, d(s), SK, "#3A2418")
        + fan(890, 500, 0.92, d(p), "#D9A282", "#5A3A20")
        + fan(520, 520, 1.12, d(p), SKD, HA)
    )
    return frame(p, s, body, k)


def kit(p, s, k="r"):
    a, b = sky(p, s)
    slats = "".join(
        f'<rect x="{x}" width="124" height="400" fill="{mix(b, "#FFFFFF", 0.05 if (x // 130) % 2 else 0.02)}"></rect><rect x="{x + 124}" width="6" height="400" fill="{a}"></rect>'
        for x in range(0, 1040, 130)
    )
    path = "M424 96C452 82 474 76 488 72C500 96 540 96 552 72C566 76 588 82 616 96L714 168L664 238L628 214C632 300 632 360 634 432H406C408 360 408 300 412 214L376 238L326 168z"
    body = (
        slats
        + f'<circle cx="520" cy="190" r="430" fill="url(#{k}l)" opacity=".32"></circle><path d="M520 70V46a14 14 0 1 0-14-14" fill="none" stroke="#D7DCE8" stroke-width="7" stroke-linecap="round"></path><path d="{path}" transform="translate(14 14)" fill="#000" opacity=".28"></path><clipPath id="{k}s"><path d="{path}"></path></clipPath><g clip-path="url(#{k}s)">{stripes(p, s, 404, 636, 7)}<path d="M424 96L326 168L376 238L412 214C410 170 414 130 424 96z" fill="{p}"></path><path d="M616 96L714 168L664 238L628 214C630 170 626 130 616 96z" fill="{p}"></path><path d="M326 168l50 70 12-9-50-70z" fill="{s}"></path><path d="M714 168l-50 70-12-9 50-70z" fill="{s}"></path><path d="M412 214C410 300 420 380 404 440H440C430 360 424 280 424 200zM628 214C630 300 620 380 636 440H600C610 360 616 280 616 200z" fill="#000" opacity=".17"></path></g><path d="M488 72C500 98 540 98 552 72" fill="none" stroke="{mix(p, "#000000", 0.35)}" stroke-width="11" stroke-linecap="round"></path>{num("12", 517, 318, 170, p, s)}<rect y="400" width="{W}" height="34" fill="#A9774A"></rect><rect y="434" width="{W}" height="12" fill="#7D5433"></rect><rect y="446" width="{W}" height="80" fill="{a}"></rect>{ball(816, 338, 62)}<g transform="translate(150 304)"><path d="M12 96C10 60 20 30 44 10L92 26C100 52 128 62 164 68C190 72 198 84 196 96z" fill="#F5F7FC"></path><path d="M12 96C10 84 12 72 16 62C60 84 130 88 196 84V96z" fill="{p if lum(p) < 0.7 else s}"></path><path d="M74 36l20-12M88 50l22-12M106 60l20-10" stroke="#171A24" stroke-width="6" stroke-linecap="round"></path></g>'
    )
    return frame(p, s, body, k)


PICTURES = {"goal": celebrate, "shot": strike, "fans": fans, "shirt": kit}
STRIPED = {81, 109, 108, 98, 67}  # football-data ids with striped shirts: Barcelona, Juventus, Inter, Milan, Newcastle


def svg(picture, primary, secondary, striped=False):
    """One of PICTURES in a club's colours, as SVG text (1040 x 520). Not thread-safe: it sets PLAIN."""
    global PLAIN
    PLAIN = not striped
    try:
        return PICTURES[picture](primary, secondary, "a")
    finally:
        PLAIN = False
