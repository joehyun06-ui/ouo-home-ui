"""Build the small, public horizontal KU100 table used only for note playback.

Run with Python + NumPy and the NPZ dataset named in the header below.
The app itself needs neither Python nor a CDN.
"""
import base64
from pathlib import Path
import sys
import textwrap
import numpy as np

HEADER = """/* Measurement data only, CC BY 4.0 https://creativecommons.org/licenses/by/4.0/
 * J. M. Arend, A. Neidhardt, C. Pörschmann (2020).
 * Spherical Near-Field (NF) HRIR Compilation of the Neumann KU100
 * https://doi.org/10.5281/zenodo.4297951 (NFHRIR_CIRC360_SOFA)
 * NPZ conversion by Saekisui, https://github.com/Saekisui/binaural-voice/tree/1ea1816/hrir
 * hrir/ku100_nearfield_circ360.npz. Subset and conversion by scripts/pack-voice-ir.py:
 * 25/50 cm, 3 degree steps, L/R, 128 samples at 48 kHz, signed 16-bit LE.
 * No speech samples. The distance level correction is applied at playback.
 */
"""
with np.load(sys.argv[1], allow_pickle=False) as src:
    assert int(src["fs"]) == 48000 and np.allclose(src["dists"][:2], [.25, .5])
    ir = src["ir"][:2, ::3]
    assert ir.shape == (2, 120, 2, 128) and np.max(abs(ir)) < 1
    encoded = base64.b64encode(np.rint(ir * 32767).astype("<i2").tobytes()).decode("ascii")
body = "const ku100 = [\n" + "".join(f"  '{s}',\n" for s in textwrap.wrap(encoded, 128)) + "].join('');\n"
body += "if(typeof module==='object'&&module.exports)module.exports=ku100;\n"
target = Path(__file__).resolve().parents[1] / "design-preview" / "voice-space-ir.js"
target.write_text(HEADER + body, encoding="utf-8")
