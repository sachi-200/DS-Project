"""Serves the static dashboard (dashboard/index.html) through Streamlit.

The dashboard itself is unchanged: this app rebuilds its data from cluster_data/ with
build_dashboard.py (into a temporary file, never into the repo), inlines the page's CSS and
JavaScript, and embeds the result. On Streamlit Community Cloud the app redeploys on every
push, so new results in cluster_data/ or dashboard changes show up without any extra step.

    streamlit run dashboard_app/streamlit_app.py
"""
import pathlib
import re
import subprocess
import sys
import tempfile

import streamlit as st
import streamlit.components.v1 as components

ROOT = pathlib.Path(__file__).resolve().parent.parent
DASH = ROOT / "dashboard"
SOURCES = [ROOT / "cluster_data", ROOT / "data" / "partitions", DASH, ROOT / "build_dashboard.py"]

st.set_page_config(page_title="FL Survey Map", page_icon="🧭", layout="wide")
# Let the dashboard use the whole window: no Streamlit header, padding or footer.
st.markdown("""<style>
header[data-testid="stHeader"], footer, #MainMenu {display: none;}
.block-container, [data-testid="stMainBlockContainer"], [data-testid="stAppViewBlockContainer"] {padding: 0 !important; max-width: 100% !important;}
[data-testid="stVerticalBlock"] {gap: 0 !important;}
[data-testid="stElementContainer"]:has(style) {display: none;}
iframe {height: 100vh !important; display: block;}
</style>""", unsafe_allow_html=True)


def stamp():
    """Latest modification time of anything the page is built from (cache key)."""
    files = [f for s in SOURCES for f in ([s] if s.is_file() else s.rglob("*")) if f.is_file()]
    return max((f.stat().st_mtime for f in files), default=0), len(files)


@st.cache_data(show_spinner="Building the dashboard from cluster_data/ ...")
def page(_stamp):
    with tempfile.TemporaryDirectory() as tmp:
        out = pathlib.Path(tmp) / "data.js"
        r = subprocess.run([sys.executable, "build_dashboard.py", "--src", "cluster_data", "--out", str(out),
                            "--partitions", "data/partitions"], cwd=ROOT, capture_output=True, text=True)
        if r.returncode == 0:
            data, note = out.read_text(), None
        else:  # fall back to the data.js committed in the repo
            data, note = (DASH / "data.js").read_text(), r.stderr[-2000:]
    html = (DASH / "index.html").read_text()
    inline = lambda js: "<script>" + js.replace("</script", "<\\/script") + "</script>"
    html = html.replace('<link rel="stylesheet" href="style.css">', "<style>" + (DASH / "style.css").read_text() + "</style>")
    for name in ["data.js", "derive.js", "app.js", "extras.js"]:
        src = data if name == "data.js" else (DASH / name).read_text()
        html = re.sub(rf'<script src="{re.escape(name)}"></script>', lambda _m, s=src: inline(s), html)
    return html, note


html, build_error = page(stamp())
if build_error:
    st.warning("Could not rebuild the data from cluster_data/, showing the committed dashboard/data.js.\n\n" + build_error)
if hasattr(st, "iframe"):  # Streamlit >= 1.50
    st.iframe(html, height=1000)
else:
    components.html(html, height=1000, scrolling=True)
