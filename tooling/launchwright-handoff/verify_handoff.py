#!/usr/bin/env python3
"""Independent receiver-side byte check for immutable Motionwright handoff ZIPs.

No Launchwright Release/Target/Scenario admission, local app execution, IPC,
network transfer, media render, publication rights or source-code evaluation.
"""
from __future__ import annotations
import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import stat
import sys
import zipfile

from strict_json import AmbiguousJSON, parse_strict_json

SCHEMA="motionwright.launchwright-immutable-artifact/1"
HEX_SHA256 = re.compile(r"[0-9a-f]{64}")

class HandoffVerificationError(ValueError):
    pass

def check(condition:bool,why:str)->None:
    if not condition:raise HandoffVerificationError(why)

def decode_handoff_json(data: bytes) -> object:
    try:
        return parse_strict_json(data)
    except AmbiguousJSON as error:
        raise HandoffVerificationError(str(error)) from error


def verify_original_member(
    archive:zipfile.ZipFile,name:str,bound:int,receipt:object,mismatch:str,
    *,captured:BytesIO|None=None,
)->None:
    descriptor=archive.getinfo(name)
    check(0<descriptor.file_size<=bound,f"Member {name} exceeds byte budget")
    check(isinstance(receipt,dict) and type(receipt.get("bytes")) is int
          and receipt["bytes"]==descriptor.file_size,mismatch)
    digest=hashlib.sha256()
    total=0
    with archive.open(name,"r") as content:
        while chunk:=content.read(1024*1024):
            total+=len(chunk)
            check(total<=bound,f"Member {name} streamed too much")
            digest.update(chunk)
            if captured is not None:
                captured.write(chunk)
    check(total==descriptor.file_size,f"Member {name} changed size during inspection")
    check(digest.hexdigest()==receipt.get("sha256"),mismatch)

def records_by_id(value: object, key: str, label: str) -> dict[str, dict]:
    check(isinstance(value, list), f"{label} must be a list")
    result = {}
    for row in value:
        check(isinstance(row, dict), f"{label} contains an invalid entry")
        identity = row.get(key)
        check(isinstance(identity, str) and bool(identity) and identity not in result,
              f"{label} contains an invalid or duplicate ID")
        result[identity] = row
    return result


def shot_references(shots: list, field: str) -> set[str]:
    result = set()
    for shot in shots:
        check(isinstance(shot, dict), "Source ProductionPlan contains an invalid shot")
        ids = shot.get(field, [])
        check(isinstance(ids, list) and all(isinstance(item, str) and item for item in ids),
              f"Source ProductionPlan has invalid {field}")
        result.update(ids)
    return result


def bounded_text(value: object, maximum: int) -> bool:
    return isinstance(value, str) and 1 <= len(value.strip()) <= maximum


def verify_source_declarations(manifest: dict, original: dict) -> None:
    design = original.get("production_design")
    check(isinstance(design, dict), "Source Project is missing its production design")
    plan = design.get("plan")
    check(isinstance(plan, dict), "Source Project is missing its ProductionPlan")
    approval = plan.get("approval")
    observed = manifest.get("source_approval")
    check(isinstance(approval, dict) and isinstance(observed, dict),
          "Missing source-bound approval declaration")
    reviewer = approval.get("reviewer")
    digest = approval.get("content_sha256")
    check(set(observed) == {"reviewer", "production_plan_sha256", "human_creative_approval_attested"}
          and bounded_text(reviewer, 200)
          and isinstance(digest, str) and HEX_SHA256.fullmatch(digest) is not None
          and observed["reviewer"] == reviewer
          and observed["production_plan_sha256"] == digest
          and observed["human_creative_approval_attested"] is True,
          "Declared source approval differs from the original ProductionPlan")

    shots = plan.get("shots")
    check(isinstance(shots, list) and 1 <= len(shots) <= 256, "Source ProductionPlan has no bounded shot list")
    source_assets = records_by_id(original.get("assets", []), "id", "Source asset ledger")
    rights = records_by_id(manifest.get("assets"), "asset_id", "Declared asset rights")
    check(len(rights) <= 128 and rights.keys() == shot_references(shots, "asset_ids"),
          "Declared asset rights differ from the approved shot sources")
    for asset_id, row in rights.items():
        expected = source_assets.get(asset_id, {}).get("content_sha256")
        check(set(row) == {"asset_id", "sha256", "owner", "usage_rights"}
              and isinstance(expected, str) and HEX_SHA256.fullmatch(expected) is not None
              and row["sha256"] == expected
              and bounded_text(row["owner"], 500) and bounded_text(row["usage_rights"], 500),
              "Declared rights do not match the original asset identity and digest")

    brief = original.get("brief", {})
    check(isinstance(brief, dict), "Source Project has an invalid brief")
    source_claims = records_by_id(brief.get("claims", []), "id", "Source claim ledger")
    claims = records_by_id(manifest.get("claims"), "claim_id", "Declared claim reviews")
    check(len(claims) <= 128 and claims.keys() == shot_references(shots, "claim_ids"),
          "Declared claim reviews differ from the approved shot claims")
    for claim_id, row in claims.items():
        check(set(row) == {"claim_id", "source_note"}
              and source_claims.get(claim_id, {}).get("source") is not None
              and bounded_text(row["source_note"], 1200),
              "Declared claim review has no matching original source")


def verify_zip(path:Path)->dict:
    check(path.is_file() and not path.is_symlink(),"Candidate handoff must be a regular ZIP")
    check(path.stat().st_size<600*1024*1024,"Handoff ZIP exceeds maximal distribution budget")
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        names = {entry.filename for entry in entries}
        fixed = {"handoff.json", "source/motionwright-project.json"}
        check(len(entries) == 3 and len(names) == 3 and fixed <= names,
              "The ZIP contains unknown, duplicate or missing files")
        (media,) = names - fixed
        check(media in {"media/creative-master.mp4", "media/creative-master.mov", "media/creative-master.mkv"},
              "The ZIP must include precisely one canonical video master")
        for entry in entries:
            unix_type = stat.S_IFMT(entry.external_attr >> 16)
            dos_directory = entry.external_attr & stat.FILE_ATTRIBUTE_DIRECTORY
            check(entry.orig_filename == entry.filename and unix_type in (0, stat.S_IFREG) and not dos_directory,
                  "The ZIP requires regular members with canonical names")
        check(archive.getinfo("handoff.json").file_size<=128*1024,"Handoff manifest too large")
        manifest=decode_handoff_json(archive.read("handoff.json"))
        check(isinstance(manifest,dict) and manifest.get("schema")==SCHEMA,
              "Unknown immutable handoff manifest")
        check(manifest.get("publication_approved") is False and
              manifest.get("backend_execution_authority") is False and
              manifest.get("launchwright_import_status")=="NOT_PERFORMED",
              "A handoff package must never claim it already published, imported or executed")
        project=manifest.get("native_project")
        master=manifest.get("master_video")
        check(isinstance(project,dict) and isinstance(master,dict),"Missing original source receipts")
        src=project.get("file")
        with BytesIO() as captured:
            verify_original_member(archive,"source/motionwright-project.json",32*1024*1024,src,
                                   "Original Project bytes differ from source receipt",captured=captured)
            original=decode_handoff_json(captured.getvalue())
        verify_original_member(archive,media,512*1024*1024,master,
                               "Media master bytes differ from original receipt")
        check(isinstance(original,dict),"Source Project must be a JSON object")
        check(original.get("id")==project.get("id") and
              original.get("generation")==project.get("generation") and
              original.get("revision")==project.get("revision"),
              "Source Project revision differs from attested manifest")
        source_schema = original.get("schema_version")
        declared_schema = project.get("schema_version")
        check(type(source_schema) is int and type(declared_schema) is int and source_schema == declared_schema,
              "Source Project schema differs from attested manifest")
        binding=manifest.get("handoff_binding")
        check(isinstance(binding,dict) and binding.get("system")=="launchwright" and
              binding.get("direction")=="artifact_output" and
              binding.get("external_kind")=="artifact" and
              binding.get("artifact_sha256")==master["sha256"] and
              binding in original.get("handoffs",[]),
              "Public Launchwright output binding differs from original Project")
        check(binding.get("local_resource")==f"project:{project['id']}",
              "Handoff local resource is not bound to this specific native project")
        verify_source_declarations(manifest, original)
        check(manifest.get("timeline_unchanged") is True,
              "Source timeline preservation was not declared")
        return {"schema":"motionwright.launchwright-receiver-inspection/1",
                "source_revision":project["revision"],
                "media_sha256":master["sha256"],
                "project_sha256":src["sha256"],
                "byte_identity":"PASS",
                "launchwright_import":"NOT_RUN",
                "creative_quality_approval":"SEPARATE",
                "publication_approved":False}

def main()->None:
    p=argparse.ArgumentParser()
    p.add_argument("zip_file",type=Path)
    a=p.parse_args()
    try:
        print(json.dumps(verify_zip(a.zip_file),sort_keys=True))
    except (OSError,KeyError,ValueError,json.JSONDecodeError,zipfile.BadZipFile) as error:
        print(f"handoff-receiver-rejected: {error}",file=sys.stderr)
        raise SystemExit(2)from error

if __name__=="__main__":main()
