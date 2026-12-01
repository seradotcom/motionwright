"""Read the synthetic branch comparison markup on one disposable GTK/WebKit window."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time

ARGS = parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--candidate-tooling", type=Path, required=True)
parser.add_argument("--css", type=Path, required=True)
parser.add_argument("--original", type=Path, required=True)
parser.add_argument("--serve", action="store_true")
args = parser.parse_args()

# Everything inside this document is synthetic and independent of AppImage,
# project files, runtime, network, and product operation credentials.
MARKER = "marker:00000000-0000-4000-8000-000000000001"
LOCK = "lock:00000000-0000-4000-8000-000000000002"
MARKER_SUMMARY = "A saved timeline marker is absent from this alternative"
LOCK_SUMMARY = "An active style lock is absent from this alternative"
COUNT = "Showing changes 1–2 of 2. Page 1 of 1."
HEADING = "Compare editable alternatives"
TITLE = "Creative alternatives evidence"
HTML = f"""<!doctype html><meta charset="utf-8"><title>Comparison fixture</title>
<style>{args.css.read_text(encoding="utf-8")}</style>
<div class="workspace-scroll review-view" style="height:700px;overflow:auto">
<header><h2>Review</h2></header>
<section class="creative-alternatives" aria-label="{TITLE}">
  <header class="creative-alternatives-heading"><div><div>
    <h3>{HEADING}</h3><p>Positive/negative studies come from explicit human judgement, not automatic ranking</p>
  </div></div><span class="mono" id="revision"></span></header>
  <p class="creative-alternatives-intro">Compare your current branch against an already saved alternative.</p>
  <div class="creative-alternatives-chooser"><label><span>Current branch</span><strong>main</strong>
  <small>Active base/head: r0/r4</small></label><svg aria-hidden="true"></svg>
  <label><span>Compare against saved branch</span><select aria-label="Creative alternative branch">
    <option>Alternate cut · r1</option></select><small>Alternative base/head: r1/r1</small></label></div>
  <div class="creative-alternatives-counts" aria-label="Alternative source comparison counts">
    <div><span>Authoring changes</span><strong>2</strong></div></div>
  <div class="creative-alternatives-diffs" aria-label="Source alternative differences">
    <article><strong>markers</strong><p>{MARKER_SUMMARY}</p><span class="mono">{MARKER}</span></article>
    <article><strong>locks</strong><p>{LOCK_SUMMARY}</p><span class="mono">{LOCK}</span></article>
    <div role="group" aria-label="Alternative differences pagination"><p role="status" aria-live="polite">{COUNT}</p></div>
  </div>
</section>
<section aria-label="Crossed row fixture">
  <div class="creative-alternatives-diffs">
    <article><strong>markers</strong><p>{MARKER_SUMMARY}</p><span class="mono">{LOCK}</span></article>
    <article><strong>locks</strong><p>{LOCK_SUMMARY}</p><span class="mono">{MARKER}</span></article>
  </div>
</section>
</div>
<script>
document.getElementById("revision").append(document.createTextNode("project r"),document.createTextNode("4"));
</script>"""

sys.path.insert(0, str(args.candidate_tooling))
import gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib
from linux_first_use_accessible import unique, walk
from linux_installed_aac31 import ReviewBridge
from ci_linux_webkit_editable_matrix import enable_session

if args.serve:
    gi.require_version("Gtk", "3.0")
    gi.require_version("WebKit2", "4.1")
    from gi.repository import Gtk, WebKit2
    enable_session()
    Gtk.init(None)
    window = Gtk.Window(title="Synthetic comparison")
    web = WebKit2.WebView()
    window.add(web)
    window.set_default_size(1440, 940)
    window.show_all()
    web.load_html(HTML, "about:blank")
    Gtk.main()
    raise SystemExit(0)

if (sys.platform != "linux" or os.environ.get("GITHUB_ACTIONS") != "true"
        or os.environ.get("GITHUB_RUN_ATTEMPT") != "1"
        or not os.environ.get("DISPLAY") or not os.environ.get("DBUS_SESSION_BUS_ADDRESS")):
    raise SystemExit("Requires an existing isolated Xvfb/dbus session")
with subprocess.Popen([sys.executable, "-B", __file__, *sys.argv[1:], "--serve"]) as child:
    try:
        if Atspi.init() not in (0, 1):
            raise SystemExit("AT-SPI initialization failed")
        deadline = time.monotonic() + 22
        bridge = ReviewBridge(Atspi, deadline=deadline, glib=GLib)
        roots = {}
        names = (TITLE, "Crossed row fixture")
        while time.monotonic() < deadline:
            bridge.pump()
            candidates = [app for app in bridge.applications() if bridge.pid(app) == child.pid]
            if len(candidates) > 1:
                raise SystemExit("Ambiguous fixture window owner")
            if candidates:
                views = walk(bridge, candidates[0])
                selected = {name: [view for view in views if view.name == name] for name in names}
                if all(selected.values()):
                    roots = {name: unique(sections, "SYNTHETIC_COMPARISON")
                             for name, sections in selected.items()}
                    break
            time.sleep(0.25)
        if not roots:
            raise SystemExit("Synthetic comparison region was not projected")
        rows, visible = [], set()
        def visit(node, ancestry):
            if len(ancestry) > 12 or len(rows) >= 150:
                raise SystemExit("Exceeded bounded comparison subtree")
            view = bridge.view(node)
            raw_role = bridge.call(node.get_role_name)
            value = None
            if "Text" in bridge.call(node.get_interfaces):
                count = bridge.call(Atspi.Text.get_character_count, node)
                if type(count) is int and 0 < count <= 256:
                    value = bridge.call(Atspi.Text.get_text, node, 0, count)
            rows.append({"path": ancestry, "role": raw_role, "view_role": view.role,
                         "name": view.name, "text": value, "states": sorted(view.states)})
            if "visible" in view.states and "defunct" not in view.states:
                visible.update((view.name, value))
            for idx, descendant in enumerate(bridge.children(node)):
                visit(descendant, ancestry + [idx])
        expected = [HEADING, "project r4", MARKER_SUMMARY, LOCK_SUMMARY, MARKER, LOCK, COUNT]
        report = {"pid": child.pid, "regions": {}}
        for name, root in roots.items():
            if bridge.owner_pid(root.node) != child.pid:
                raise SystemExit("The fixture section owner changed")
            rows, visible = [], set()
            visit(root.node, [])
            report["regions"][name] = {"legacy_checks": {label: label in visible for label in expected},
                                       "tree": rows}
        with args.original.open("x", encoding="utf-8") as out:
            json.dump(report, out, ensure_ascii=False, sort_keys=True, indent=2)
            out.write("\n")
    finally:
        child.terminate()
        child.wait(timeout=5)
