#!/usr/bin/env python3
"""Synthetic immutable native handoff tests. Never publishes to Launchwright."""
from __future__ import annotations
import hashlib
import io
import json
import os
import stat
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile
from export_handoff import Refused,package,relative_file,validate
from verify_handoff import verify_zip,HandoffVerificationError

PROJECT="018f0000-0000-7000-8000-000000000001"
GENERATION="018f0000-0000-7000-8000-000000000002"
SCENE="018f0000-0000-7000-8000-000000000003"
CLAIM="018f0000-0000-7000-8000-000000000004"
ASSET="018f0000-0000-7000-8000-000000000005"
BINDING="018f0000-0000-7000-8000-000000000006"
DIGEST="ab"*32

class HandoffContractTests(unittest.TestCase):
    def setUp(self)->None:
        self.tmp=tempfile.TemporaryDirectory(prefix="mw-launchwright-immutable-")
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.master=self.root/"output"/"master.mp4"
        self.master.parent.mkdir(parents=True)
        self.master.write_bytes(b"\x00\x00\x00\x14ftypisom\x00\x00\x00\x00isom0000 synthetic original")
        msha=hashlib.sha256(self.master.read_bytes()).hexdigest()
        self.project=self.root/"project"/"native.json"
        self.project.parent.mkdir(parents=True)
        self.payload={
            "schema_version":3,"id":PROJECT,"generation":GENERATION,"revision":12,
            "title":"Original synthetic test",
            "scenes":[{"id":SCENE}],
            "assets":[{"id":ASSET,"content_sha256":DIGEST}],
            "brief":{"claims":[{"id":CLAIM,"text":"An attested original test claim",
                "source":{"kind":"asset","asset_id":ASSET},"context":"synthetic",
                "source_revision":"r12"}]},
            "production_design":{"plan":{"objective":"A reviewable original product story",
                "shots":[{"scene_id":SCENE,"purpose":"Own illustration",
                 "claim_ids":[CLAIM],"asset_ids":[ASSET],"evidence_kind":"synthetic_labeled"}],
                "approval":{"content_sha256":"bc"*32,"reviewer":"Owner reviewer","note":"Source approval, not release grant"}}},
            "handoffs":[{"id":BINDING,"system":"launchwright","direction":"artifact_output",
                "external_kind":"artifact","external_id":"target-artifact-approval-ref",
                "external_revision":"r1","local_resource":"project:"+PROJECT,
                "artifact_sha256":msha}]
        }
        self.save_project()
        self.request={
            "schema":"motionwright.launchwright-handoff-request/1","mode":"synthetic_fixture",
            "project_snapshot":self.ref(self.project),
            "master_video":self.ref(self.master),
            "expected_project":{"id":PROJECT,"generation":GENERATION,"revision":12},
            "handoff_binding_id":BINDING,
            "asset_rights":[{"asset_id":ASSET,"sha256":DIGEST,"owner":"Original fixture",
                            "usage_rights":"Fixture author approved for isolated test","authorized":True}],
            "claim_reviews":[{"claim_id":CLAIM,"verified":True,
                              "source_note":"Source bound to an original synthetic illustrative artifact"}],
            "owner_review":{"reviewer":"Owner reviewer","approval_content_sha256":"bc"*32,
                            "creative_approved":True,"publication_requested":False},
        }

    def save_project(self)->None:
        self.project.write_text(json.dumps(self.payload,sort_keys=True,separators=(",",":"))+"\n")

    def ref(self,p:Path)->dict:
        return {"path":str(p.relative_to(self.root)),
                "sha256":hashlib.sha256(p.read_bytes()).hexdigest()}

    def refresh(self)->None:
        self.save_project()
        self.request["project_snapshot"]=self.ref(self.project)

    def test_real_handoff_requires_native_project_and_approval_validation(self)->None:
        self.request["mode"]="real_work"
        self.payload["production_design"]["plan"]["objective"]="Changed after approval"
        self.refresh()
        output=self.root/"not-created"/"handoff.zip"

        with patch("subprocess.run") as check:
            check.return_value.returncode=2
            with self.assertRaisesRegex(Refused,"Native project or its recorded plan approval is invalid"):
                package(self.request,self.root,output)

        check.assert_called_once()
        self.assertEqual(check.call_args.kwargs["input"],self.project.read_bytes())
        self.assertFalse(output.parent.exists())

    def test_zip_preserves_exact_project_and_master_without_publish_authority(self)->None:
        first=self.root/"handoff-1.zip"
        result=package(self.request,self.root,first)
        self.assertEqual(result["status"],"SYNTHETIC_HANDOFF_PROTOCOL_ONLY")
        self.assertFalse(result["publication_approved"])
        with zipfile.ZipFile(first)as archive:
            self.assertIsNone(archive.testzip())
            manifest=json.loads(archive.read("handoff.json"))
            self.assertEqual(archive.read("source/motionwright-project.json"),self.project.read_bytes())
            self.assertEqual(archive.read("media/creative-master.mp4"),self.master.read_bytes())
            self.assertEqual(manifest["native_project"]["revision"],12)
            self.assertEqual(manifest["master_video"]["sha256"],self.ref(self.master)["sha256"])
            self.assertFalse(manifest["publication_approved"])
            self.assertEqual(manifest["launchwright_import_status"],"NOT_PERFORMED")
            self.assertTrue(manifest["timeline_unchanged"])
        other=package(self.request,self.root,self.root/"handoff-2.zip")
        self.assertEqual(result["archive_sha256"],other["archive_sha256"])
        with self.assertRaisesRegex(Refused,"overwrite"):
            package(self.request,self.root,first)

    def test_refuses_private_creative_state_before_creating_an_archive(self)->None:
        for scope in ("active", "base_state", "current_state"):
            with self.subTest(scope=scope):
                active=self.payload["production_design"]
                active.pop("taste_profile", None)
                self.payload.pop("branch_workspaces", None)
                if scope=="active":
                    active["taste_profile"]={"label":"Private synthetic preference"}
                else:
                    self.payload["branch_workspaces"]=[{
                        "base_state":{}, "current_state":{},
                        scope:{"production_design":{"project_decisions":[{"id":"synthetic-private"}]}},
                    }]
                self.refresh()
                archive=self.root/"handoff"/f"{scope}.zip"
                with self.assertRaisesRegex(Refused,"Private creative state"):
                    package(self.request,self.root,archive)
                self.assertFalse(archive.parent.exists())

    def test_private_snapshot_consent_is_bound_to_exact_bytes(self)->None:
        self.payload["production_design"]["project_decisions"]=[{"id":"synthetic-private"}]
        self.refresh()
        archive=self.root/"handoff.zip"
        with self.assertRaisesRegex(Refused,"exact snapshot SHA-256"):
            package(self.request,self.root,archive,private_snapshot_sha256="0"*64)
        self.assertFalse(archive.exists())

        admitted_sha=self.request["project_snapshot"]["sha256"]
        admitted_bytes=self.project.read_bytes()
        result=package(self.request,self.root,archive,private_snapshot_sha256=admitted_sha)
        self.assertFalse(result["publication_approved"])
        with zipfile.ZipFile(archive) as contents:
            self.assertEqual(contents.read("source/motionwright-project.json"),admitted_bytes)

        self.payload["production_design"]["project_decisions"].append({"id":"later"})
        self.refresh()
        with self.assertRaisesRegex(Refused,"exact snapshot SHA-256"):
            package(self.request,self.root,self.root/"later.zip",private_snapshot_sha256=admitted_sha)

    def test_packages_only_the_snapshot_bytes_checked_for_private_state(self)->None:
        admitted=self.project.read_bytes()
        archive=self.root/"handoff.zip"

        def replace_after_validation(*args,**kwargs):
            result=validate(*args,**kwargs)
            self.payload["production_design"]["taste_profile"]={"label":"Late private preference"}
            self.save_project()
            return result

        with patch("export_handoff.validate",side_effect=replace_after_validation):
            package(self.request,self.root,archive)
        with zipfile.ZipFile(archive) as contents:
            self.assertEqual(contents.read("source/motionwright-project.json"),admitted)
        self.assertNotEqual(self.project.read_bytes(),admitted)

    def test_archive_is_visible_only_after_receiver_verification(self)->None:
        output=self.root/"handoff.zip"
        before=set(self.root.iterdir())

        def verify_before_publishing(staged):
            self.assertNotEqual(staged,output)
            self.assertFalse(output.exists())
            return verify_zip(staged)

        with patch("export_handoff.verify_zip",side_effect=verify_before_publishing) as verifier:
            result=package(self.request,self.root,output)
        verifier.assert_called_once()
        self.assertEqual(result["archive_sha256"],hashlib.sha256(output.read_bytes()).hexdigest())
        self.assertEqual(set(self.root.iterdir()),before|{output})

    def test_source_hashing_stops_when_the_original_grows_after_stat(self)->None:
        admitted=self.master.read_bytes()
        output=self.root/"handoff.zip"
        file_open=Path.open
        read_count=0

        class GrowingOriginal(io.BytesIO):
            def read(self, size=-1):
                nonlocal read_count
                data=super().read(size)
                read_count+=len(data)
                return data

        def open_source(path, mode="r", *args, **kwargs):
            if path==self.master and mode=="rb":
                return GrowingOriginal(admitted+b"!"*4096)
            return file_open(path,mode,*args,**kwargs)

        with patch.object(Path,"open",new=open_source):
            with self.assertRaises(Refused):
                package(self.request,self.root,output)
        self.assertLessEqual(read_count,len(admitted)+1)
        self.assertFalse(output.exists())

    def test_late_media_replacement_never_creates_a_handoff(self)->None:
        output=self.root/"handoff.zip"
        original=self.master.read_bytes()
        before=set(self.root.iterdir())
        replacements=(
            (original[:-1]+b"!", "Receiver validation rejected"),
            (original+b"!", "Master did not keep its admitted byte count"),
        )
        for replacement,expected_error in replacements:
            with self.subTest(expected_error=expected_error):
                self.master.write_bytes(original)

                def replace_after_validation(*args,**kwargs):
                    admitted=validate(*args,**kwargs)
                    self.master.write_bytes(replacement)
                    return admitted

                with patch("export_handoff.validate",side_effect=replace_after_validation):
                    with self.assertRaisesRegex(Refused,expected_error):
                        package(self.request,self.root,output)
                self.assertEqual(set(self.root.iterdir()),before)

    def test_failed_media_write_does_not_leave_an_archive(self)->None:
        output=self.root/"handoff.zip"
        before=set(self.root.iterdir())
        open_member=zipfile.ZipFile.open

        def fail_media(archive,name,mode="r",*args,**kwargs):
            if mode=="w" and isinstance(name,zipfile.ZipInfo) and name.filename.startswith("media/"):
                raise OSError("Interrupted media write")
            return open_member(archive,name,mode,*args,**kwargs)

        with patch("zipfile.ZipFile.open",new=fail_media):
            with self.assertRaisesRegex(OSError,"Interrupted media write"):
                package(self.request,self.root,output)
        self.assertEqual(set(self.root.iterdir()),before)

    def test_verified_package_never_overwrites_a_concurrent_destination(self)->None:
        output=self.root/"handoff.zip"
        before=set(self.root.iterdir())

        def verify_then_create_destination(staged):
            verified=verify_zip(staged)
            with output.open("xb") as winner:
                winner.write(b"Concurrent owner file")
            return verified

        with patch("export_handoff.verify_zip",side_effect=verify_then_create_destination):
            with self.assertRaisesRegex(Refused,"overwrite"):
                package(self.request,self.root,output)
        self.assertEqual(output.read_bytes(),b"Concurrent owner file")
        self.assertEqual(set(self.root.iterdir()),before|{output})

    def test_mutated_master_and_stale_project_are_rejected(self)->None:
        self.master.write_bytes(b"\x00\x00\x00\x14ftypisom---tampered")
        with self.assertRaisesRegex(Refused,"content changed"):
            package(self.request,self.root,self.root/"tampered.zip")
        self.master.write_bytes(b"\x00\x00\x00\x14ftypisom\x00\x00\x00\x00isom0000 synthetic original")
        self.request["expected_project"]["revision"]=11
        with self.assertRaisesRegex(Refused,"stale"):
            package(self.request,self.root,self.root/"stale.zip")

    def test_project_claims_and_source_rights_are_mandatory(self)->None:
        self.request["asset_rights"]=[]
        with self.assertRaisesRegex(Refused,"rights declaration"):
            package(self.request,self.root,self.root/"missing-rights.zip")
        self.request["asset_rights"]=[{"asset_id":ASSET,"sha256":DIGEST,"owner":"fixture",
                                      "usage_rights":"fixture only","authorized":True}]
        self.payload["brief"]["claims"][0]["source"]=None
        self.refresh()
        with self.assertRaisesRegex(Refused,"sourced claim"):
            package(self.request,self.root,self.root/"no-source.zip")

    def test_handoff_binding_cannot_cross_destination_or_change_master(self)->None:
        self.payload["handoffs"][0]["system"]="another-company"
        self.refresh()
        with self.assertRaisesRegex(Refused,"approved exact"):
            package(self.request,self.root,self.root/"other.zip")
        self.payload["handoffs"][0]["system"]="launchwright"
        self.payload["handoffs"][0]["artifact_sha256"]="c"*64
        self.refresh()
        with self.assertRaisesRegex(Refused,"approved exact"):
            package(self.request,self.root,self.root/"wrong-master.zip")

    def test_approval_never_requests_publication_and_is_source_specific(self)->None:
        self.request["owner_review"]["publication_requested"]=True
        with self.assertRaisesRegex(Refused,"cannot request publication"):
            package(self.request,self.root,self.root/"publish.zip")
        self.request["owner_review"]["publication_requested"]=False
        self.request["owner_review"]["approval_content_sha256"]="c"*64
        with self.assertRaisesRegex(Refused,"exact approved ProductionPlan"):
            package(self.request,self.root,self.root/"forged-approval.zip")

    def test_symlinked_media_cannot_be_packaged(self)->None:
        mirror=self.root/"source-link.mp4"
        try:
            mirror.symlink_to(self.master)
        except OSError as error:
            if os.name=="nt" and getattr(error,"winerror",None)==1314:
                self.skipTest("Windows lacks symlink creation privileges; Linux CI tests this")
            raise
        self.request["master_video"]={"path":"source-link.mp4",
                                      "sha256":self.ref(self.master)["sha256"]}
        with self.assertRaisesRegex(Refused,"symlink"):
            package(self.request,self.root,self.root/"link.zip")

    def test_master_path_traversal_refused_independently_on_every_platform(self)->None:
        self.request["master_video"]={"path":"../private-master.mp4",
                                      "sha256":self.ref(self.master)["sha256"]}
        with self.assertRaisesRegex(Refused,"escaped"):
            package(self.request,self.root,self.root/"escape.zip")

    def test_portable_handoff_paths_reject_windows_anchors_before_file_access(self)->None:
        aliases=(r"\outside\master.mp4", r"E:relative\master.mp4", r"E:\absolute\master.mp4",
                 r"..\outside\master.mp4", r".. \outside\master.mp4", "output/master.mp4:alternate.mp4")
        for alias in aliases:
            with self.subTest(alias=alias):
                ref=self.ref(self.master)
                ref["path"]=alias
                with (patch.object(Path,"lstat",side_effect=AssertionError("Invalid path was inspected")),
                      self.assertRaisesRegex(Refused,"escaped")):
                    relative_file(self.root,ref,1024,"Approved master")

    def test_reparse_points_in_a_source_path_are_refused_before_opening(self)->None:
        original_lstat=Path.lstat
        reference=self.ref(self.master)
        for reparse in (self.root,self.master.parent,self.master):
            with self.subTest(part=reparse.name):
                def lstat(path):
                    metadata=original_lstat(path)
                    if path==reparse:
                        return SimpleNamespace(st_mode=metadata.st_mode,st_size=metadata.st_size,
                                               st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
                    return metadata

                with (patch.object(Path,"lstat",new=lstat),
                      patch.object(Path,"open",side_effect=AssertionError("Reparse path was opened")),
                      self.assertRaisesRegex(Refused,"reparse point")):
                    if reparse==self.root:
                        validate(self.request,self.root)
                    else:
                        relative_file(self.root,reference,1024,"Approved master")

    def test_unrecognized_manifest_privilege_is_rejected(self)->None:
        self.request["publish_now"]=True
        with self.assertRaisesRegex(Refused,"exactly"):
            package(self.request,self.root,self.root/"unauthorized.zip")

    def test_independent_receiver_verifies_bundle_and_rejects_tampered_content(self)->None:
        source=self.root/"original.zip"
        package(self.request,self.root,source)
        good=verify_zip(source)
        self.assertEqual(good["byte_identity"],"PASS")
        self.assertEqual(good["launchwright_import"],"NOT_RUN")
        self.assertFalse(good["publication_approved"])
        altered=self.root/"altered.zip"
        with zipfile.ZipFile(source,"r")as original,zipfile.ZipFile(altered,"w")as dest:
            for name in original.namelist():
                data=original.read(name)
                if name=="media/creative-master.mp4":
                    data=b"invalid new movie bytes"
                dest.writestr(name,data)
        with self.assertRaisesRegex(HandoffVerificationError,"differ from original"):
            verify_zip(altered)

    def test_receiver_rejects_an_incorrect_original_byte_count_with_matching_hash(self)->None:
        source=self.root/"original.zip"
        package(self.request,self.root,source)
        with zipfile.ZipFile(source) as archive:
            contents={name:archive.read(name) for name in archive.namelist()}
        for member in ("project","master"):
            for changed in ("wrong","text","absent"):
                with self.subTest(member=member,changed=changed):
                    manifest=json.loads(contents["handoff.json"])
                    receipt=manifest["native_project"]["file"] if member=="project" else manifest["master_video"]
                    if changed=="wrong":
                        receipt["bytes"]+=1
                    elif changed=="text":
                        receipt["bytes"]=str(receipt["bytes"])
                    else:
                        del receipt["bytes"]
                    candidate=self.root/f"{member}-{changed}.zip"
                    with zipfile.ZipFile(candidate,"w") as archive:
                        for name,data in contents.items():
                            archive.writestr(name,json.dumps(manifest).encode() if name=="handoff.json" else data)
                    with self.assertRaisesRegex(HandoffVerificationError,"bytes differ from"):
                        verify_zip(candidate)

    def test_receiver_does_not_infer_release_from_forged_manifest(self)->None:
        source=self.root/"original.zip"
        package(self.request,self.root,source)
        altered=self.root/"publish.zip"
        with zipfile.ZipFile(source,"r")as original,zipfile.ZipFile(altered,"w")as dest:
            for name in original.namelist():
                data=original.read(name)
                if name=="handoff.json":
                    manifest=json.loads(data)
                    manifest["publication_approved"]=True
                    data=json.dumps(manifest).encode()
                dest.writestr(name,data)
        with self.assertRaisesRegex(HandoffVerificationError,"never claim"):
            verify_zip(altered)

    def test_full_project_handoff_requires_exact_project_resource(self)->None:
        resources=(f"scene:{PROJECT}", f"project:{PROJECT}/other", f"other:project:{PROJECT}")
        for index,resource in enumerate(resources):
            with self.subTest(resource=resource):
                output=self.root/f"handoff-{index}.zip"
                self.payload["handoffs"][0]["local_resource"]=resource
                self.refresh()
                with self.assertRaisesRegex(Refused,"specific native project"):
                    package(self.request,self.root,output)
                self.assertFalse(output.exists())

    def test_receiver_rejects_rehashed_binding_for_another_resource_scope(self)->None:
        source=self.root/"original.zip"
        package(self.request,self.root,source)
        with zipfile.ZipFile(source) as archive:
            contents={name:archive.read(name) for name in archive.namelist()}
        project=json.loads(contents["source/motionwright-project.json"])
        project["handoffs"][0]["local_resource"]=f"scene:{PROJECT}"
        raw=json.dumps(project).encode()
        manifest=json.loads(contents["handoff.json"])
        manifest["native_project"]["file"].update(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
        manifest["handoff_binding"]=project["handoffs"][0]
        contents["handoff.json"]=json.dumps(manifest).encode()
        contents["source/motionwright-project.json"]=raw
        candidate=self.root/"wrong-resource.zip"
        with zipfile.ZipFile(candidate,"w") as archive:
            for name,raw in contents.items():
                archive.writestr(name,raw)
        with self.assertRaisesRegex(HandoffVerificationError,"specific native project"):
            verify_zip(candidate)

    def test_owner_project_and_request_reject_duplicate_or_nonfinite_json(self)->None:
        from export_handoff import load_owner_json
        valid=self.project.read_bytes()
        duplicate=b'{"revision":0,'+valid[1:]
        nonfinite=b'{"revision":NaN,'+valid[1:]
        for payload, message in ((duplicate,"duplicate JSON object key"),
                                 (nonfinite,"non-finite JSON")):
            with self.subTest(message=message):
                self.project.write_bytes(payload)
                self.request["project_snapshot"]=self.ref(self.project)
                with self.assertRaisesRegex(Refused,message):
                    package(self.request,self.root,self.root/"ambiguous.zip")
                with self.assertRaisesRegex(Refused,message):
                    load_owner_json(payload,"Project")
        request=json.dumps(self.request,separators=(",",":")).encode()
        with self.assertRaisesRegex(Refused,"duplicate JSON object key"):
            load_owner_json(b'{"mode":"real_work",'+request[1:],"Request")

    def test_receiver_rejects_duplicate_manifest_and_rehashed_project(self)->None:
        source=self.root/"original.zip"
        package(self.request,self.root,source)
        with zipfile.ZipFile(source)as archive:
            contents={name:archive.read(name) for name in archive.namelist()}
        manifest_copy=b'{"publication_approved":true,'+contents["handoff.json"][1:]
        project_copy=b'{"revision":999,'+contents["source/motionwright-project.json"][1:]
        manifest=json.loads(contents["handoff.json"])
        manifest["native_project"]["file"].update(bytes=len(project_copy),sha256=hashlib.sha256(project_copy).hexdigest())
        for label,updates in (
            ("duplicate-manifest",{"handoff.json":manifest_copy}),
            ("duplicate-project",{
                "handoff.json":json.dumps(manifest,sort_keys=True).encode(),
                "source/motionwright-project.json":project_copy,
            }),
        ):
            with self.subTest(label=label):
                dest=self.root/(label+".zip")
                with zipfile.ZipFile(dest,"w")as archive:
                    for name,body in contents.items():
                        archive.writestr(name,updates.get(name,body))
                with self.assertRaisesRegex(HandoffVerificationError,"duplicate JSON object key"):
                    verify_zip(dest)


if __name__=="__main__":unittest.main()
