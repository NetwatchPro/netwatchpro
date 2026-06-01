#!/usr/bin/env python3
"""Generate installer assets. Icon is the pre-designed switch icon."""
import base64, os, sys
from pathlib import Path

ICON_B64 = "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"

def main():
    out_dir = Path(__file__).parent / "assets"
    out_dir.mkdir(exist_ok=True)

    # Write the switch icon
    icon_path = out_dir / "icon.ico"
    icon_path.write_bytes(base64.b64decode(ICON_B64))
    print(f"  Created: {icon_path} ({icon_path.stat().st_size} bytes)")

    # Generate wizard banner (164x314 BMP for NSIS)
    try:
        from PIL import Image, ImageDraw
        w, h = 164, 314
        img  = Image.new("RGB", (w, h), (10, 14, 26))
        draw = ImageDraw.Draw(img)
        # Gradient-ish stripes
        for i in range(0, h, 4):
            alpha = int(30 + 20 * (i / h))
            draw.line([(0, i), (w, i)], fill=(alpha, alpha + 20, alpha + 60))
        # Title text
        draw.rectangle([12, 40, w-12, 42], fill=(59, 130, 246))
        for y_off, text, size, color in [
            (55,  "NetWatch", 22, (96, 165, 250)),
            (80,  "Pro",      22, (96, 165, 250)),
            (120, "Network",  11, (100, 116, 139)),
            (135, "Monitoring", 11, (100, 116, 139)),
        ]:
            # Simple pixel text approximation via rectangles
            pass
        # Draw a mini switch shape
        sx, sy = 32, 180
        draw.rounded_rectangle([sx, sy, sx+100, sy+28], radius=4,
                                fill=(20, 35, 70), outline=(59, 130, 246))
        for i in range(8):
            px = sx + 8 + i * 11
            color = (34, 197, 94) if i < 6 else (100, 116, 139)
            draw.rectangle([px, sy+8, px+7, sy+14], fill=color)
        for i in range(4):
            cx = sx + 15 + i * 24
            draw.line([(cx, sy+28), (cx, sy+50)], fill=(59, 130, 246, 160), width=1)
            draw.ellipse([cx-3, sy+48, cx+3, sy+54], fill=(59, 130, 246))
        banner_path = out_dir / "wizard_banner.bmp"
        img.save(str(banner_path), "BMP")
        print(f"  Created: {banner_path} ({banner_path.stat().st_size} bytes)")
    except ImportError:
        # Pillow not available — create minimal valid BMP
        banner_path = out_dir / "wizard_banner.bmp"
        w, h = 164, 314
        row_size = ((w * 3 + 3) & ~3)
        pixel_data = (bytes([26, 14, 10] * w) + bytes(row_size - w*3)) * h
        bmp = (b"BM" + (54 + len(pixel_data)).to_bytes(4,"little") +
               b"\x00\x00\x00\x00" + b"\x36\x00\x00\x00" +
               b"\x28\x00\x00\x00" + w.to_bytes(4,"little") +
               h.to_bytes(4,"little") + b"\x01\x00\x18\x00" +
               b"\x00\x00\x00\x00" + len(pixel_data).to_bytes(4,"little") +
               b"\x00"*16 + pixel_data)
        banner_path.write_bytes(bmp)
        print(f"  Created: {banner_path} (minimal BMP)")

if __name__ == "__main__":
    print("Generating installer assets...")
    main()
    print("Done.")
