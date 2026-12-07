"""P3 component view: the P2 view (Figure 6) updated to what the code contains.
Green = components the demonstration scenario exercises. Amber = changed from the P2 design.
Run: python3 components-p3.py  ->  components-p3.png
"""
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch

BLUE = ("#EEF3FA", "#3B6FB6"); GREEN = ("#DCEBDD", "#2F6B3A"); AMBER = ("#FFF4E0", "#B26B00")
W, H = 2.6, 0.78
NODES = {
    "C1": (3.2, 6.2, "C1 Customer Web App\npublic/customer/", GREEN, "-"),
    "C2": (9.0, 6.2, "C2 Staff & Manager Web App\npublic/staff/  public/manager/", GREEN, "-"),
    "C8": (1.6, 4.2, "C8 Payment Adapter\nsrc/payment/adapter.js", GREEN, "-"),
    "C6": (4.8, 4.2, "C6 Order Manager\nsrc/orders/", GREEN, "-"),
    "C7": (8.0, 4.2, "C7 Live Update Hub\nsrc/live/ (push + 1-s poll)", GREEN, "-"),
    "C3": (11.2, 4.2, "C3 Access Control\nsrc/access/", BLUE, "-"),
    "C4": (4.0, 2.4, "C4 Menu Manager\nsrc/menu/", BLUE, "-"),
    "C5": (7.2, 2.4, "C5 Table & QR Manager\nsrc/tables/", BLUE, "-"),
    "GW": (1.0, 0.7, "Sandbox payment gateway\nstands in for Square", AMBER, "--"),
    "C9": (7.2, 0.7, "C9 Data Store\nSQLite (replaces PostgreSQL)", AMBER, "-"),
}

fig, ax = plt.subplots(figsize=(13, 7.4), dpi=170)
ax.set_xlim(-0.6, 13.0); ax.set_ylim(-0.1, 7.2); ax.axis("off")

def zone(x0, y0, x1, y1, label, top=True):
    ax.add_patch(FancyBboxPatch((x0, y0), x1 - x0, y1 - y0, boxstyle="round,pad=0.02,rounding_size=0.15",
                                fill=False, ls=(0, (4, 3)), ec="#999999", lw=1))
    if top:
        ax.text(x0 + 0.12, y1 - 0.1, label, fontsize=9.5, color="#555555", va="top")
    else:
        ax.text(x1 - 0.12, y0 + 0.08, label, fontsize=9.5, color="#555555", va="bottom", ha="right")

zone(0.0, 5.55, 10.8, 6.95, "Browsers (phone · staff tablet)")
zone(-0.1, 1.4, 12.85, 5.0, "One Node.js server process · src/app.js", top=False)

for k, (x, y, label, (fc, ec), ls) in NODES.items():
    w = 3.4 if k in ("C9", "C2") else W
    ax.add_patch(FancyBboxPatch((x - w / 2, y - H / 2), w, H, boxstyle="round,pad=0.02,rounding_size=0.14",
                                fc=fc, ec=ec, lw=1.4, ls=ls, zorder=3))
    ax.text(x, y, label, ha="center", va="center", fontsize=10, zorder=4, linespacing=1.35)

def edge(a, b, label="", dashed=False, color="#444444", rad=0.0, dx=(0, 0), lpos=0.5, loff=(0, 0)):
    (xa, ya), (xb, yb) = NODES[a][:2], NODES[b][:2]
    xa += dx[0]; xb += dx[1]
    ya += (H / 2 if yb > ya else -H / 2) if abs(yb - ya) > 0.5 else 0
    yb += (-H / 2 if yb > ya else H / 2) if abs(yb - ya) > 0.5 else 0
    if abs(yb - ya) <= 0.5:
        s = 1 if xb > xa else -1
        xa += s * W / 2; xb -= s * W / 2
    ax.annotate("", xy=(xb, yb), xytext=(xa, ya), zorder=2,
                arrowprops=dict(arrowstyle="-|>", color=color, lw=1.2, ls="--" if dashed else "-",
                                connectionstyle=f"arc3,rad={rad}", shrinkA=1, shrinkB=1, mutation_scale=12))
    if label:
        ax.text(xa + (xb - xa) * lpos + loff[0], ya + (yb - ya) * lpos + loff[1], label, fontsize=9,
                color=color, ha="center", va="center", zorder=5,
                bbox=dict(boxstyle="round,pad=0.15", fc="white", ec="none"))

edge("C1", "C6", "cart · submit · bill", dx=(0.5, -0.4), loff=(0.2, 0))
edge("C1", "C8", "pay", dx=(-0.6, 0.2))
edge("C2", "C6", "queue · status", dx=(-0.8, 0.6), lpos=0.45)
edge("C2", "C3", "login", dx=(0.7, -0.3))
edge("C7", "C1", "push", dashed=True, color="#2F6B3A", dx=(-0.6, 0.9), lpos=0.62, loff=(0, 0.05))
edge("C7", "C2", "push", dashed=True, color="#2F6B3A", dx=(0.6, -0.4), lpos=0.5)
edge("C8", "C6", "mark Paid")
edge("C6", "C7", "publish")
edge("C6", "C4", dx=(-0.4, 0.3))
edge("C6", "C5", dx=(0.6, -0.5))
edge("C8", "GW", "checkout", dx=(-0.3, 0.3), lpos=0.5, loff=(-0.55, 0))
edge("GW", "C8", "signed result", dashed=True, color="#B26B00", dx=(0.9, 0.3), lpos=0.2, loff=(0.8, 0))
edge("C4", "C9", dx=(0.0, -1.6))
edge("C5", "C9")
edge("C3", "C9", dx=(-0.6, 1.5), rad=0.0)
edge("C6", "C9", dx=(0.65, -1.25))

ax.text(-0.5, -0.05, "Green: exercised by the demonstration scenario.  Amber: differs from the P2 design (§3.3).  Dashed arrows: pushes and the gateway's signed result.",
        fontsize=8.5, color="#555555", va="bottom")
plt.savefig("components-p3.png", bbox_inches="tight", facecolor="white")
