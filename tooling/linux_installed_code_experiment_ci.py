"""Use one authenticated AppImage for the disposable evaluator refusal case."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from types import SimpleNamespace
import zipfile

import linux_installed_code_experiment as experiment
import native_host_installed_shared_state as installed
import source_checkout_observation as source
import storage_schema_contract as storage

REPO = "seradotcom/motionwright"
REF = "refs/heads/integrate/phase1-final-composition-20261027"
AUTHORITY = "allow-one-experiment-and-decline"
PRODUCT = "dac0f6b0f4ad289bf76c58dd83c346968c52e972"
SDK = "79b26b4164408356a53d1257765c2c2c0b344b25"
BUNDLE_RUN = 46285070403
ARTIFACT = 15319999399
ARCHIVE = {"bytes": 215103999, "sha256": "9d139258aeaa5be92e3c015c66695ac89eb1a384459cdfdfa67222c51f5a0031"}
IMAGE = {"bytes": 186817016, "sha256": "36a0ea7ca84848ac51da50c0bd4e49c3b271714537a3bd68615b6304be3e678c"}
RECEIPT = {"bytes": 1668, "sha256": "9644fc4b34e6bac0da0eee880bd4f1c57eaf67723aca19533e43efb43ba934d9"}
BINARY_SHA = "86343a8592d7fd9c4b802cbbeec6060b5e97d6f3af786d924ebfd4b11a21d466"
IMAGE_MEMBER = ("target/linux-captured/x86_64-unknown-linux-gnu/release/bundle/appimage/"
                "Motionwright_0.1.0_amd64.AppImage")
RECEIPT_MEMBER = "ci-evidence/linux-candidate.json"


def admit_run(env):
    revision = env.get("MW_EVALUATOR_VERIFIER_SHA", "")
    experiment.need(
        env.get("GITHUB_REPOSITORY") == REPO and env.get("GITHUB_REF") == REF
        and env.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
        and env.get("GITHUB_JOB") == "linux-evaluator-decline"
        and env.get("GITHUB_RUN_ATTEMPT") == "1"
        and re.fullmatch(r"[1-9][0-9]{0,15}", env.get("GITHUB_RUN_ID", ""))
        and re.fullmatch(r"[0-9a-f]{40}", revision) and revision == env.get("GITHUB_SHA")
        and env.get("MW_EVALUATOR_AUTHORITY") == AUTHORITY,
        "CODE_EXPERIMENT_EXACT_FIXTURE_AUTHORITY_REQUIRED",
    )
    return revision


def capture_archive(directory):
    prefix = f"repos/{REPO}/actions"
    run = json.loads(subprocess.check_output(
        ["gh", "api", f"{prefix}/runs/{BUNDLE_RUN}"], timeout=30))
    meta = json.loads(subprocess.check_output(
        ["gh", "api", f"{prefix}/artifacts/{ARTIFACT}"], timeout=30))
    experiment.need(
        run["id"] == BUNDLE_RUN and run["head_sha"] == PRODUCT
        and run["conclusion"] == "success" and run["run_attempt"] == 1
        and meta["id"] == ARTIFACT and meta["name"] == "motionwright-linux-candidate"
        and meta["workflow_run"]["id"] == BUNDLE_RUN and meta["expired"] is False
        and meta["digest"] == "sha256:" + ARCHIVE["sha256"] and meta["size_in_bytes"] == ARCHIVE["bytes"],
        "CODE_EXPERIMENT_ORIGINAL_ARTIFACT_PROVENANCE_CHANGED",
    )
    directory.mkdir(mode=0o700)
    with (directory / "candidate.zip").open("xb") as output:
        subprocess.run(["gh", "api", f"{prefix}/artifacts/{ARTIFACT}/zip"],
                       stdout=output, stdin=subprocess.DEVNULL, check=True, timeout=300)


def read_member(bundle, name, target, expected):
    matches = [member for member in bundle.infolist() if member.filename == name]
    experiment.need(len(matches) == 1 and matches[0].file_size == expected["bytes"],
                    "CODE_EXPERIMENT_ORIGINAL_MEMBER_MISMATCH")
    with bundle.open(matches[0]) as stream, target.open("xb") as output:
        shutil.copyfileobj(stream, output, length=1024 * 1024)
    experiment.need(source.regular_file(target, expected["bytes"]) == expected,
                    "CODE_EXPERIMENT_ORIGINAL_MEMBER_CHANGED")


def extract_archive_inputs(directory):
    archive = directory / "candidate.zip"
    experiment.need(source.regular_file(archive, ARCHIVE["bytes"]) == ARCHIVE,
                    "CODE_EXPERIMENT_ORIGINAL_ARCHIVE_CHANGED")
    image = directory / Path(IMAGE_MEMBER).name
    receipt = directory / Path(RECEIPT_MEMBER).name
    with zipfile.ZipFile(archive) as bundle:
        read_member(bundle, IMAGE_MEMBER, image, IMAGE)
        read_member(bundle, RECEIPT_MEMBER, receipt, RECEIPT)
    return image, receipt


def observe(directory, verifier, product):
    experiment.need(not os.environ.get("GH_TOKEN") and not os.environ.get("GITHUB_TOKEN"),
                    "CODE_EXPERIMENT_DOWNLOAD_CREDENTIAL_IN_GUI_ENVIRONMENT")
    image, receipt = extract_archive_inputs(directory)
    image.chmod(0o700)
    cohort = storage.admit_checkout(product, PRODUCT)
    experiment.need(installed.read_json(product / "SOURCE_LOCK.json")["dependencies"]["semwright"]["revision"] == SDK,
                    "CODE_EXPERIMENT_ORIGINAL_SDK_CHANGED")
    evidence = directory / "observation"
    evidence.mkdir(mode=0o700)
    installed.publish(evidence / "source-binding.json", {
        "product": PRODUCT, "semwright": SDK, "verifier": verifier, "bundle_run": BUNDLE_RUN,
        "artifact_id": ARTIFACT, "archive": ARCHIVE, "image": IMAGE, "receipt": RECEIPT,
        "run": int(os.environ["GITHUB_RUN_ID"]), "attempt": 1, "automatic_retry": False,
    })
    args = SimpleNamespace(artifact=image, candidate_receipt=receipt, namespace=evidence,
                           source_sha=PRODUCT, semwright_sha=SDK)
    with installed.supervise_own_processes():
        installed.extract_installed_bundle(args)
        result = experiment.observe_candidate_decline(
            evidence=evidence / "evaluator", appimage=image, expected_appimage_sha=IMAGE["sha256"],
            app_run=args.app_run, installed_binary=args.installed_binary, expected_binary_sha=BINARY_SHA,
            source_sha=PRODUCT, semwright_sha=SDK, storage_cohort=cohort, allow_fixture_experiment=True,
        )
    experiment.need(result["state"] == "PASS_NEGATIVE_ONLY", "CODE_EXPERIMENT_NEGATIVE_NOT_OBSERVED")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("download", "observe"))
    args = parser.parse_args()
    experiment.need(sys.platform == "linux" and os.environ.get("GITHUB_ACTIONS") == "true",
                    "CODE_EXPERIMENT_HOSTED_LINUX_REQUIRED")
    verifier = admit_run(os.environ)
    repo = Path.cwd()
    source.source_observation(repo, verifier, (
        ".github/workflows/runtime-first-use.yml",
        "tooling/linux_installed_code_experiment_ci.py", "tooling/linux_installed_code_experiment.py",
    ))
    temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    directory = temp / ("mw-installed-evaluator-" + os.environ["GITHUB_RUN_ID"])
    if args.operation == "download":
        capture_archive(directory)
    else:
        observe(directory, verifier, repo.parent / "p")


if __name__ == "__main__":
    main()
