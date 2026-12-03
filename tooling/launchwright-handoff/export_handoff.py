#!/usr/bin/env python3
"""Immutable, owner-reviewed Motionwright -> Launchwright artifact handoff.

Only packs an already-exported native Project snapshot, an existing video and
a source-bound public Launchwright HandoffBinding. No rendering, backend
duplication, Launchwright private storage, network or publish authority.
"""
from __future__ import annotations
import argparse
from collections.abc import Iterator
import hashlib
import json
import os
from pathlib import Path, PureWindowsPath
import re
import stat
import subprocess
import sys
import tempfile
from typing import BinaryIO
import zipfile
from verify_handoff import verify_zip, HandoffVerificationError
from strict_json import AmbiguousJSON, parse_strict_json

SCHEMA="motionwright.launchwright-handoff-request/1"
OUT_SCHEMA="motionwright.launchwright-immutable-artifact/1"
HEX=re.compile(r"^[0-9a-f]{64}$")
UUID=re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
MAX_MASTER=512*1024*1024
MAX_PROJECT=32*1024*1024
MAX_REQUEST=512*1024

class Refused(ValueError):
    pass

def require(condition:bool,message:str)->None:
    if not condition:raise Refused(message)

def load_owner_json(data:bytes,label:str)->object:
    try:
        return parse_strict_json(data)
    except AmbiguousJSON as error:
        raise Refused(f"{label}: {error}") from error


def exact_fields(value:object,fields:set[str],name:str)->dict:
    require(isinstance(value,dict) and set(value)==fields,
            f"{name} must contain exactly {sorted(fields)}")
    return value

def original_chunks(handle:BinaryIO,size:int,name:str)->Iterator[bytes]:
    remaining=size
    while remaining:
        block=handle.read(min(1024*1024,remaining))
        require(bool(block),f"{name} did not keep its admitted byte count")
        remaining-=len(block)
        yield block
    require(not handle.read(1),f"{name} did not keep its admitted byte count")


def plain_source_metadata(path: Path, label: str) -> os.stat_result:
    try:
        metadata = path.lstat()
    except (FileNotFoundError, NotADirectoryError) as error:
        raise Refused(f"{label} file missing") from error
    require(not stat.S_ISLNK(metadata.st_mode), f"{label} contains a symlink")
    # A Windows junction can look like an ordinary directory to is_symlink().
    require(not getattr(metadata, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
            f"{label} contains a reparse point")
    return metadata


def relative_file(root:Path,reference:object,budget:int,name:str)->tuple[Path,dict]:
    ref=exact_fields(reference,{"path","sha256"},name)
    require(isinstance(ref["path"],str) and 1<=len(ref["path"])<=240
            and isinstance(ref["sha256"],str) and HEX.fullmatch(ref["sha256"]) is not None,
            f"{name} must be a pinned relative file and digest")
    rel=Path(ref["path"])
    windows=PureWindowsPath(ref["path"])
    require(not rel.anchor and not windows.anchor and ":" not in ref["path"]
            and not any(part == ".." or part != part.rstrip(" .") for part in windows.parts)
            and rel.suffix.lower() in (".json",".mp4",".mov",".mkv"),
            f"{name} path is unsupported or escaped")
    directory = root
    for part in rel.parts[:-1]:
        directory /= part
        require(stat.S_ISDIR(plain_source_metadata(directory, name).st_mode), f"{name} file missing")
    file = directory / rel.name
    metadata = plain_source_metadata(file, name)
    require(stat.S_ISREG(metadata.st_mode), f"{name} file missing")
    size = metadata.st_size
    require(0<size<=budget,f"{name} exceeds its byte budget")
    digest=hashlib.sha256()
    with file.open("rb",buffering=0)as handle:
        for block in original_chunks(handle,size,name):
            digest.update(block)
    require(digest.hexdigest()==ref["sha256"],f"{name} content changed from its admitted SHA")
    return file,{"path":ref["path"],"sha256":digest.hexdigest(),"bytes":size}

def identity(value:object,name:str)->str:
    require(isinstance(value,str) and UUID.fullmatch(value.lower()) is not None,
            f"{name} must be an exact UUID")
    return value.lower()

def includes_private_creative_state(project:dict)->bool:
    def includes_private_design(state:object)->bool:
        require(isinstance(state,dict),"Project branch state is malformed")
        design=state.get("production_design",{})
        require(isinstance(design,dict),"Production design is malformed")
        decisions=design.get("project_decisions",[])
        require(isinstance(decisions,list),"Project decisions are malformed")
        return design.get("taste_profile") is not None or bool(decisions)

    workspaces=project.get("branch_workspaces",[])
    require(isinstance(workspaces,list),"Project branch workspaces are malformed")
    if includes_private_design(project):
        return True
    for workspace in workspaces:
        require(isinstance(workspace,dict),"Project branch workspace is malformed")
        if includes_private_design(workspace.get("base_state")) or includes_private_design(workspace.get("current_state")):
            return True
    return False

def require_native_approval(project_bytes: bytes, project_sha256: str) -> None:
    # Use Domain's canonical plan digest over the bytes going into the ZIP.
    # Keep Cargo diagnostics and validator errors out of the handoff record.
    repository = Path(__file__).resolve().parents[2]
    try:
        result = subprocess.run(
            ["cargo", "run", "--locked", "--offline", "--quiet", "-p", "motionwright-domain",
             "--example", "validate_handoff_source"],
            cwd=repository, input=project_bytes, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, check=False, timeout=300,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise Refused("Native project validation could not run. Check the local Rust toolchain and dependency cache.") from error
    require(result.returncode != 2, "Native project or its recorded plan approval is invalid")
    require(result.returncode == 0 and result.stdout.strip() == project_sha256.encode("ascii"),
            "Native project validation could not be completed. Check the local Rust toolchain and dependency cache.")


def validate(
    request:dict,root:Path,*,private_snapshot_sha256:str|None=None,
)->tuple[dict,bytes,Path]:
    require(stat.S_ISDIR(plain_source_metadata(root, "Artifact root").st_mode),
            "Artifact root must be an owner-controlled directory")
    root=root.resolve(strict=True)
    r=exact_fields(request,{"schema","mode","project_snapshot","master_video",
             "expected_project","handoff_binding_id","asset_rights","claim_reviews","owner_review"}, "Handoff")
    require(r["schema"]==SCHEMA,"Unknown immutable handoff request schema")
    require(r["mode"] in ("real_work","synthetic_fixture"),"Unknown immutable handoff mode")
    pfile,pref=relative_file(root,r["project_snapshot"],MAX_PROJECT,"Project snapshot")
    vfile,vref=relative_file(root,r["master_video"],MAX_MASTER,"Approved master")
    require(vfile.suffix.lower() in (".mp4",".mov",".mkv"),"Master requires a video container")
    with vfile.open("rb",buffering=0)as handle:
        header=handle.read(24)
    require((len(header)>=12 and header[4:8]==b"ftyp")
            or (vfile.suffix.lower()==".mkv" and header[:4]==b"\x1aE\xdf\xa3"),
            "Master lacks a bounded MOV/MP4/Matroska container signature")
    require(pfile.suffix.lower()==".json","Project snapshot must be the original exported native JSON")
    with pfile.open("rb",buffering=0) as source:
        project_bytes=b"".join(original_chunks(source,pref["bytes"],"Project snapshot"))
    require(hashlib.sha256(project_bytes).hexdigest()==pref["sha256"],
            "Project snapshot changed before inspection")
    project=load_owner_json(project_bytes,"Project snapshot")
    require(isinstance(project,dict),"Project snapshot is not a native project object")
    if private_snapshot_sha256 is not None:
        require(private_snapshot_sha256==pref["sha256"],
                "Private creative state consent must match the exact snapshot SHA-256")
    require(not includes_private_creative_state(project) or private_snapshot_sha256 is not None,
            "Private creative state requires explicit consent for this project snapshot")
    identity_project=exact_fields(r["expected_project"],{"id","generation","revision"},"Project revision")
    for name in ("id","generation"):
        require(identity(project.get(name),f"Current project {name}")==identity(identity_project[name],f"Requested {name}"),
                "The supplied project snapshot belongs to another project/generation")
    revision=identity_project["revision"]
    require(type(revision) is int and 0<=revision<1_000_000_000
            and project.get("revision")==revision,"Project revision is stale or malformed")
    require(type(project.get("schema_version")) is int,"Project requires the native schema version")
    binding_id=identity(r["handoff_binding_id"],"Handoff ID")
    bindings=project.get("handoffs")
    require(isinstance(bindings,list),"No native external handoff registry exists")
    matches=[item for item in bindings if isinstance(item,dict)
             and str(item.get("id","")).lower()==binding_id]
    require(len(matches)==1,"Exactly one project-owned Launchwright handoff binding is required")
    binding=matches[0]
    require(binding.get("system")=="launchwright"
            and binding.get("direction")=="artifact_output"
            and binding.get("external_kind")=="artifact"
            and binding.get("artifact_sha256")==vref["sha256"],
            "Handoff binding is not an approved exact media artifact reference")
    require(isinstance(binding.get("external_id"),str) and binding["external_id"].strip()
            and len(binding["external_id"])<=256,
            "Handoff destination must be one explicit public artifact reference")
    require(binding.get("local_resource")==f"project:{project['id']}",
            "Handoff local resource is not bound to this specific native project")
    plan=project.get("production_design",{}).get("plan")
    require(isinstance(plan,dict),"A production plan must exist before handoff")
    approval=plan.get("approval")
    require(isinstance(approval,dict) and
            isinstance(approval.get("content_sha256"),str)
            and HEX.fullmatch(approval["content_sha256"]) is not None,
            "ProductionPlan is missing exact source-bound human approval")
    owner=exact_fields(r["owner_review"],{"reviewer","approval_content_sha256",
            "creative_approved","publication_requested"}, "Owner review")
    require(owner["creative_approved"] is True and owner["publication_requested"] is False,
            "Handoff requires human creative approval but cannot request publication")
    require(isinstance(owner["reviewer"],str) and 1<=len(owner["reviewer"].strip())<=200
            and owner["reviewer"]==approval.get("reviewer")
            and owner["approval_content_sha256"]==approval["content_sha256"],
            "Owner review is not bound to the exact approved ProductionPlan")
    scenes=project.get("scenes",[])
    require(isinstance(scenes,list) and scenes,"Native project has no authored scenes")
    shot_list=plan.get("shots")
    require(isinstance(shot_list,list) and 1<=len(shot_list)<=256,
            "Handoff requires at least one specifically authored shot")
    scene_ids={item.get("id") for item in scenes if isinstance(item,dict)}
    require(all(isinstance(shot,dict) and shot.get("scene_id") in scene_ids for shot in shot_list),
            "ProductionPlan contains an absent scene")
    actual_assets=project.get("assets",[])
    require(isinstance(actual_assets,list),"Project source asset ledger invalid")
    assets={item.get("id"):item for item in actual_assets if isinstance(item,dict)}
    covered={asset_id for shot in shot_list for asset_id in shot.get("asset_ids",[])}
    rights=r["asset_rights"]
    require(isinstance(rights,list) and len(rights)<=128,"Rights declarations exceed budget")
    rights_ids=set()
    for entry in rights:
        a=exact_fields(entry,{"asset_id","sha256","owner","usage_rights","authorized"}, "Asset rights")
        require(a["asset_id"] in covered and a["asset_id"] not in rights_ids,
                "Rights declaration is missing an actual independently referenced project asset")
        rights_ids.add(a["asset_id"])
        require(a["asset_id"] in assets and
                assets[a["asset_id"]].get("content_sha256")==a["sha256"]
                and isinstance(a["sha256"],str) and HEX.fullmatch(a["sha256"]) is not None,
                "Source media digest does not match the native asset ledger")
        require(a["authorized"] is True
                and all(isinstance(a[key],str) and 1<=len(a[key].strip())<=500 for key in ("owner","usage_rights")),
                "Source rights are not affirmatively documented")
    require(covered==rights_ids,"Each shot source must have an exact rights declaration")
    claim_list=project.get("brief",{}).get("claims",[])
    require(isinstance(claim_list,list) and len(claim_list)<=512,"Native claim ledger invalid")
    claims={item.get("id"):item for item in claim_list if isinstance(item,dict)}
    needed={claim for shot in shot_list for claim in shot.get("claim_ids",[])}
    reviews=r["claim_reviews"]
    require(isinstance(reviews,list) and len(reviews)<=128,"Claims review list exceeds budget")
    reviewed=set()
    for item in reviews:
        c=exact_fields(item,{"claim_id","verified","source_note"},"Claim review")
        require(c["claim_id"] in needed and c["claim_id"] not in reviewed,
                "Claim review references a duplicate or unplanned assertion")
        reviewed.add(c["claim_id"])
        require(c["verified"] is True and c["claim_id"] in claims and
                claims[c["claim_id"]].get("source") is not None,
                "No independently sourced claim verification is provided")
        require(isinstance(c["source_note"],str) and 1<=len(c["source_note"].strip())<=1200,
                "Claim verification requires an explicit original-source note")
    require(needed==reviewed,"Every claim displayed in the approved plan must be reviewed")
    if r["mode"] == "real_work":
        require_native_approval(project_bytes, pref["sha256"])
    manifest={
        "schema":OUT_SCHEMA,
        "scope":"exact_native_motionwright_revision_and_existing_public_launchwright_binding",
        "mode":r["mode"],"native_project":{
            "id":project["id"],"generation":project["generation"],"revision":revision,
            "schema_version":project["schema_version"],"file":pref},
        "master_video":vref,
        "handoff_binding":binding,
        "source_approval":{"reviewer":owner["reviewer"],
                           "production_plan_sha256":approval["content_sha256"],
                           "human_creative_approval_attested":True},
        "assets":[{"asset_id":item["asset_id"],"sha256":item["sha256"],
                   "owner":item["owner"],"usage_rights":item["usage_rights"]}
                  for item in rights],
        "claims":[{"claim_id":item["claim_id"],"source_note":item["source_note"]}
                  for item in reviews],
        "timeline_unchanged":True,
        "launchwright_import_status":"NOT_PERFORMED",
        "publication_approved":False,
        "backend_execution_authority":False,
        "creative_quality_independently_verified":False,
        "technical_media_decode_verified":False,
    }
    return manifest,project_bytes,vfile

def package(
    request:dict,root:Path,output:Path,*,private_snapshot_sha256:str|None=None,
)->dict:
    require(not output.exists(),"Refusing to overwrite a handoff or prior approval evidence")
    manifest,project_bytes,vfile=validate(request,root,private_snapshot_sha256=private_snapshot_sha256)
    output.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".motionwright-handoff-",dir=output.parent) as staging:
        staged=Path(staging)/"handoff.zip"
        with zipfile.ZipFile(staged,"x",compression=zipfile.ZIP_STORED,allowZip64=True) as archive:
            snapshot=zipfile.ZipInfo("source/motionwright-project.json",date_time=(2026,1,1,0,0,0))
            snapshot.external_attr=0o644<<16
            with archive.open(snapshot,"w") as dest:
                dest.write(project_bytes)
            video=zipfile.ZipInfo("media/creative-master"+vfile.suffix.lower(),date_time=(2026,1,1,0,0,0))
            video.external_attr=0o644<<16
            media_bytes=manifest["master_video"]["bytes"]
            with vfile.open("rb",buffering=0) as inp,archive.open(video,"w") as dest:
                for block in original_chunks(inp,media_bytes,"Master"):
                    dest.write(block)
            info=zipfile.ZipInfo("handoff.json",date_time=(2026,1,1,0,0,0))
            info.external_attr=0o644<<16
            archive.writestr(info,json.dumps(manifest,sort_keys=True,indent=2).encode()+b"\n")
        # The receiver checks the completed ZIP in an owner-only directory
        # before the chosen destination can expose any of its contents.
        try:
            receiver=verify_zip(staged)
            require(receiver["byte_identity"]=="PASS",
                    "Source/receiver handoff SHA verification failed")
        except (HandoffVerificationError,OSError,KeyError,ValueError,zipfile.BadZipFile) as error:
            raise Refused("Receiver validation rejected the immutable handoff bytes") from error
        digest=hashlib.sha256()
        with staged.open("rb") as data:
            while chunk:=data.read(1024*1024):
                digest.update(chunk)
        archive_bytes=staged.stat().st_size
        try:
            # Windows rename is exclusive. On POSIX a same-filesystem hard
            # link provides exclusive publication without changing ZIP bytes.
            if os.name=="nt":
                staged.rename(output)
            else:
                os.link(staged,output)
        except FileExistsError as error:
            raise Refused("Refusing to overwrite a handoff or prior approval evidence") from error
    return {"status":"SYNTHETIC_HANDOFF_PROTOCOL_ONLY" if request["mode"]=="synthetic_fixture"
            else "SOURCE_BOUND_LAUNCHWRIGHT_IMPORT_PENDING",
            "archive_sha256":digest.hexdigest(),"archive_bytes":archive_bytes,
            "creative_approval":"OWNER_RECORDED_NOT_AUTHENTICATED",
            "publication_approved":False}

def main()->None:
    parser=argparse.ArgumentParser()
    parser.add_argument("request",type=Path)
    parser.add_argument("--root",type=Path,required=True)
    parser.add_argument("--output",type=Path,required=True)
    parser.add_argument("--include-private-creative-state",metavar="SNAPSHOT_SHA256",
                        help="Include private taste and decisions from this exact snapshot in the local ZIP")
    args=parser.parse_args()
    try:
        require(args.request.is_file() and not args.request.is_symlink()
                and args.request.stat().st_size<=MAX_REQUEST,"Handoff request missing or oversized")
        request=load_owner_json(args.request.read_bytes(),"Handoff request")
        result=package(request,args.root,args.output,
                       private_snapshot_sha256=args.include_private_creative_state)
        print(json.dumps(result,sort_keys=True))
    except (OSError,Refused,json.JSONDecodeError)as error:
        print(f"handoff-refused: {error}",file=sys.stderr)
        raise SystemExit(2)from error
if __name__=="__main__":main()
