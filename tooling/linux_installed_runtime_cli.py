"""Read the installed Integrations CLI compatibility indicator through AT-SPI."""
from __future__ import annotations

import re

import linux_first_use_accessible as ui
from linux_hybrid_original_receipt import canonical_uuid, require
from linux_installed_aac31 import same_window, wait_for

PANEL = "Runtime boundaries"
RUNTIME_TITLE = "Semwright production runtime"
RUNTIME_BADGE = re.compile(r"\b(READY|INCOMPATIBLE|CHECKING|UNAVAILABLE|WRONG RESOURCE|INVALID|UNCONFIGURED|BROWSER DEMO)\b")
PROJECT_RESOURCE = re.compile(r"\bproject:([0-9a-f-]{36})(?![0-9a-f-])")
VERSION = re.compile(r"[0-9]{1,9}(\.[0-9]{1,9}){2}")
MAX_NODE_TEXT = 4096
MAX_PANEL_TEXT = 32 * 1024


class RuntimeCliMismatch(ValueError):
    """A settled runtime row disagreed with the admitted observation."""

    def __init__(self, diagnostic):
        super().__init__("The installed CLI status, versions, SDK pin or executable digest disagree")
        self.diagnostic = diagnostic


def _panel_visible(view):
    return ((view.role, view.name) == ("section", PANEL)
            and "visible" in view.states and "defunct" not in view.states)


def _visible(view):
    return "visible" in view.states and "defunct" not in view.states


def _bounded_text(bridge, node):
    interface = bridge.call(node.get_text_iface)
    if interface is None:
        return ""
    size = bridge.call(bridge.api.Text.get_character_count, interface)
    if not 0 < size <= MAX_NODE_TEXT:
        return ""
    text = bridge.call(bridge.api.Text.get_text, interface, 0, size) or ""
    require(len(text) == size, "Runtime accessibility text changed while reading")
    return text


def _normalized(text):
    return " ".join(text.replace("\ufffc", " ").split())


def _panel_text(bridge, views):
    parts = []
    remaining = MAX_PANEL_TEXT
    for view in views:
        if not _visible(view):
            continue
        part = view.name or _bounded_text(bridge, view.node)
        if part and len(part) <= MAX_NODE_TEXT:
            remaining -= len(part) + 1
            require(remaining >= 0, "Runtime panel exceeded the observation limit")
            parts.append(part)
    return _normalized(" ".join(parts))


def observe_runtime_cli(bridge, binding, journal, *, project_id, generation, revision,
                        sdk_pin, observed_version, expected_version, executable_sha256=None):
    """Observe a settled project-scoped --version check without activating any control.

    The installed first-use supervisor owns package, connection, and project admission.
    This panel corroborates the resource and the displayed CLI version, pin and digest prefix.
    """
    canonical_uuid(project_id)
    canonical_uuid(generation)
    require(type(revision) is int and revision >= 0, "Invalid admitted project revision")
    require(isinstance(sdk_pin, str) and re.fullmatch(r"[0-9a-f]{40}", sdk_pin) is not None,
            "Invalid admitted SDK pin")
    require(all(isinstance(version, str) and VERSION.fullmatch(version)
                for version in (observed_version, expected_version)), "Invalid expected CLI versions")
    compatible = observed_version == expected_version
    require((not compatible and executable_sha256 is None)
            or (isinstance(executable_sha256, str) and re.fullmatch(r"[0-9a-f]{64}", executable_sha256)),
            "The READY lane requires the admitted executable digest")
    digest_prefix = executable_sha256[:12] if compatible else None
    expected_badge = "READY" if compatible else "INCOMPATIBLE"
    pin_text = f"Motionwright source pin {sdk_pin[:12]}… is dependency evidence, not a binary source-revision attestation."
    if compatible:
        detail = (re.escape(f"Semwright CLI {observed_version} matches supported {expected_version}; "
                            f"executable {digest_prefix}… and connection ")
                  + r"[0-9a-f]{12}" + re.escape(f"… were locally validated. {pin_text}"))
    else:
        detail = re.escape(f"Semwright CLI {observed_version} is present, but Motionwright currently supports "
                           f"{expected_version}. {pin_text}")
    expected_row = re.compile(re.escape(RUNTIME_TITLE) + r"\s+" + detail + r"\s+" + expected_badge)

    def observe():
        panel = ui.unique([view for view in bridge.tree(binding) if _panel_visible(view)],
                          "RUNTIME_BOUNDARIES_PANEL")
        same_window(bridge, binding, panel)
        views = ui.walk(bridge, panel.node)
        row = ui.unique([view for view in views
                         if (view.role, view.name) == ("section", RUNTIME_TITLE) and _visible(view)],
                        "RUNTIME_CLI_ROW")
        # A named WebKit group exposes the complete row through Text even when
        # the accessibility tree omits the detail span as a separate child.
        text = _normalized(_bounded_text(bridge, row.node))
        badges = set(RUNTIME_BADGE.findall(text))
        if not badges or badges == {"CHECKING"}:
            raise ui.NotReady("RUNTIME_CLI_STATUS_PENDING")
        badge_matches = badges == {expected_badge}
        exact_row_matches = expected_row.fullmatch(text) is not None
        if not (badge_matches and exact_row_matches):
            def matches(pattern):
                return re.search(pattern, text) is not None

            version_end = r"(?![a-zA-Z0-9+_-]|\.[0-9])"
            raise RuntimeCliMismatch({
                "badges": sorted(badges),
                "badge_matches": badge_matches,
                "exact_row_matches": exact_row_matches,
                "observed_version_matches": matches(
                    r"\bSemwright CLI\s*" + re.escape(observed_version) + version_end),
                "expected_version_matches": matches(
                    r"(?:matches supported|currently supports)\s*" + re.escape(expected_version) + version_end),
                "sdk_pin_matches": matches(r"\bMotionwright source pin\s*" + re.escape(sdk_pin[:12]) + "…"),
                "executable_digest_required": compatible,
                "executable_digest_matches": compatible and matches(
                    r"\bexecutable\s*" + re.escape(digest_prefix) + "…"),
            })
        panel_text = _panel_text(bridge, views)
        require("Required resource:" in panel_text and set(PROJECT_RESOURCE.findall(panel_text)) == {project_id},
                "The installed runtime panel belongs to another project")
        current = bridge.refresh_view(panel.node)
        require(_panel_visible(current), "The Runtime boundaries panel changed")
        same_window(bridge, binding, current)

    wait_for(bridge, observe, seconds=30)
    result = {
        "project_id": project_id, "generation": generation, "revision": revision, "sdk_pin": sdk_pin,
        "cli_status": expected_badge.lower(), "observed_version": observed_version, "expected_version": expected_version,
        "executable_sha256_prefix": digest_prefix, "broker_registry_observed": False, "host_authority_observed": False,
    }
    journal.put("runtime-cli-observed", result)
    return result
