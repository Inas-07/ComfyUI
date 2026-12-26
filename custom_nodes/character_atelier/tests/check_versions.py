"""Run with python_embeded/python.exe -B -s. All commits use a disposable worktree."""
from pathlib import Path
import json
import sys
import tempfile
import unittest

from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from version_store import BRANCH, Versions, git, read, workflow_settings


class TestVersions(unittest.TestCase):
    def test_empty_stage_stack_matches_old_previews_without_hiding_lora_settings(self):
        graph = {"nodes": [{"id": 8, "type": "AtelierSkinStage"}, {"id": 9, "type": "AtelierAnimaModel"}],
                 "links": [[10, 9, 0, 10, 0], [12, 9, 1, 11, 0], [14, 9, 1, 12, 0]]}
        before = workflow_settings(graph)
        stack = {"id": 84, "type": "Power Lora Loader (rgthree)", "properties": {"atelierStageLoras": True},
                 "widgets_values": [{}, {"type": "PowerLoraLoaderHeaderWidget"}, {}, ""]}
        graph["nodes"].append(stack)
        for link in graph["links"]:
            link[1] = 84
        graph["links"].extend([[66, 9, 0, 84, 0], [67, 9, 1, 84, 1]])
        self.assertEqual(workflow_settings(graph), before)
        stack["mode"] = 4
        self.assertEqual(workflow_settings(graph), before)
        graph["links"].append([68, 84, 1, 99, 0])
        self.assertNotEqual(workflow_settings(graph), before)
        graph["links"].pop()
        stack["widgets_values"].insert(2, {"lora": "test.safetensors", "on": True, "strength": .7})
        self.assertNotEqual(workflow_settings(graph), before)
        off = workflow_settings(graph)
        stack["mode"] = 0
        self.assertNotEqual(workflow_settings(graph), off)

    def test_default_stage_paste_matches_pre_upgrade_snapshot_only(self):
        graph = {"nodes": [{"id": 3, "type": "AtelierAdapterBrush"},
                           {"id": 8, "type": "AtelierSkinStage"},
                           {"id": 19, "type": "AtelierComposite"}],
                 "links": [[31, 8, 3, 19, 3, "MASK"]]}
        before = workflow_settings(graph)
        node = graph["nodes"][2]
        node.update(type="AtelierStageComposite", widgets_values=[1, "按选区外扩", 5])
        graph["links"].append([66, 3, 8, 19, 6, "MASK"])
        self.assertEqual(workflow_settings(graph), before)
        node["widgets_values"] = ["选区羽化", "按选区外扩", 5, "向内", 5, 1]
        self.assertNotEqual(workflow_settings(graph), before)
        for mix, method in [(0, "直接回贴"), (.25, "旧版混合"), (1, "旧版混合")]:
            node["widgets_values"] = [mix, "按选区外扩", 5]
            slider = workflow_settings(graph)
            node["widgets_values"] = [method, "按选区外扩", 5, "向内", 5, mix]
            self.assertEqual(workflow_settings(graph), slider)
        node["widgets_values"] = [1, "按选区外扩", 5]
        node["widgets_values"][0] = 0
        self.assertNotEqual(workflow_settings(graph), before)
        node["widgets_values"][0] = 1
        graph["links"][-1][2] = 2
        self.assertNotEqual(workflow_settings(graph), before)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.v = v = Versions(root/"repo", root/"photos", root/"state", root/"inputs", root/"outputs")
        for directory in (v.code, v.inputs, v.outputs):
            directory.mkdir()
        git(v.code, "init", "-q", "-b", "main")
        git(v.code, "config", "user.name", "Fixture")
        git(v.code, "config", "user.email", "fixture@localhost")
        git(v.code, "worktree", "add", "--orphan", "-b", BRANCH, str(v.archive))
        git(v.archive, "commit", "--allow-empty", "-m", "init")
        Image.new("RGBA", (13,9), (10,20,30,90)).save(v.inputs/"in.png")
        for i,c in enumerate(["red", "blue"]):
            Image.new("RGB", (13,9), c).save(v.outputs/f"{i}.png")

    def tearDown(self):
        self.temp.cleanup()

    def job(self, name="in.png", created=1):
        api={"1":{"class_type":"LoadImage","inputs":{"image":name}},
             "3":{"class_type":"AtelierBrush","inputs":{"原图":["1",0],"笔迹":"", "方案":"自己画选区"}},
             "20":{"class_type":"AtelierSave","inputs":{"filename_prefix":"test"}}}
        graph={"id":"workflow", "nodes":[{"id":1,"type":"LoadImage","widgets_values":[name]},
                  {"id":3,"type":"AtelierBrush","widgets_values":["自己画选区",json.dumps({"id":name})]}]}
        extra={"extra_pnginfo":{"workflow":graph}, "create_time":created, "private_key":"DO_NOT_EXPORT"}
        outputs={"20":{"images":[{"filename":f"{i}.png","type":"output"} for i in range(2)]},
                 "77":{"images":[{"filename":"ignored.png","type":"temp"}]}, "9":{"seeds":["11, 99"]}}
        return dict(prompt=[0,"pid",api,extra,[]],status={"completed":True},outputs=outputs)

    def test_skin_handoff_carries_the_selected_version_not_a_live_mask(self):
        v=self.v
        run=self.job()
        prompt=run["prompt"][2]
        strokes={"id":"in.png","size":[13,9],"maps":{"Canny SDXL":[]}}
        record={"id":"in.png","m":"mask","seam":{"mask":"band"},"key":"old","savedAt":1}
        prompt["3"]["inputs"].update(方案="红蓝分区",笔迹=json.dumps(record))
        prompt["8"]=dict(class_type="AtelierSkinStage",inputs=dict(原图=["1",0],修改范围=["3",0],手绘边缘=json.dumps(strokes)))
        prompt["15"]=dict(class_type="KSampler",inputs={"seed":4})
        key=v.capture("skin",run)
        row=v.save(key,"skin","")
        self.assertEqual((row["stage"],row["seeds"]),("skinGen",["4"]))
        prompt["3"]["inputs"]["笔迹"]=""
        got=v.transfer(key,1,True)
        self.assertEqual(got["edges"]["id"],got["name"])
        self.assertEqual(got["record"]["id"],got["name"])
        self.assertEqual(got["record"]["key"],row["images"][1]["sha256"])
        self.assertEqual(got["record"]["seam"],record["seam"])
        self.assertNotIn("savedAt",got["record"])
        self.assertEqual((v.inputs/got["name"]).read_bytes(),(v.outputs/"1.png").read_bytes())
        again=v.transfer(key,0,target_stage="skinGen")
        self.assertEqual(again["record"]["m"],"mask")
        self.assertEqual(again["edges"]["id"],again["name"])
        self.assertNotIn("scope",again)
        self.assertEqual(v.transfer(key,1,target_stage="clothGen")["scope"],"仅红蓝交叠")

    def test_adapter_transfer_keeps_family_and_stage_local_protection(self):
        run=self.job()
        prompt=run["prompt"][2]
        prompt["3"]["class_type"]="AtelierAdapterBrush"
        prompt["3"]["inputs"].update(方案="红蓝分区",保护绿色=False,笔迹=json.dumps({"id":"in.png","m":"mask"}))
        prompt["8"]=dict(class_type="AtelierSkinStage",inputs=dict(原图=["1",0],修改范围=["3",0]))
        prompt["9"]=dict(class_type="AtelierAnimaModel",inputs={})
        key=self.v.capture("anima",run)
        row=self.v.save(key,"anima","")
        self.assertEqual(row["family"],"ANIMA")
        self.assertFalse(self.v.transfer(key,0,target_stage="skinGen")["protectGreen"])
        self.assertNotIn("protectGreen",self.v.transfer(key,0,target_stage="clothGen"))

    def test_il_handoff_uses_only_the_paste_lock_never_legacy_brush_protection(self):
        for legacy, protect in ((True, False), (False, False), (False, True)):
            run = self.job()
            prompt = run["prompt"][2]
            prompt["3"]["class_type"] = "AtelierAdapterBrush"
            prompt["3"]["inputs"].update(方案="红蓝分区", 笔迹=json.dumps({"id":"in.png","m":"mask"}))
            prompt["8"] = dict(class_type="AtelierSkinStage", inputs=dict(原图=["1",0], 修改范围=["3",0]))
            prompt["9"] = dict(class_type="AtelierILModel", inputs=dict(参考设置=["81",0]))
            prompt["81"] = dict(class_type="AtelierILReference", inputs={})
            if legacy:
                prompt["3"]["inputs"]["保护绿色"] = True
                prompt["73"] = dict(class_type="AtelierSkinReference", inputs=dict(局部皮肤=["81",2]))
            else:
                prompt["3"]["class_type"] = "AtelierILSkinBrush"
                prompt["81"]["class_type"] = "AtelierILSkinReference"
                prompt["19"] = dict(class_type="AtelierILSkinComposite", inputs=dict(保护绿色=protect))
            prompt["14"] = dict(class_type="SetLatentNoiseMask", inputs=dict(mask=["73",1] if legacy else ["81",2]))
            prompt["15"] = dict(class_type="KSampler", inputs=dict(model=["73",0] if legacy else ["10",0]))
            key = self.v.capture(f"il-{legacy}-{protect}",run)
            self.v.save(key,"IL","")
            self.assertEqual(self.v.transfer(key,0,target_stage="skinGen")["protectGreen"],protect)
            self.assertNotIn("protectGreen",self.v.transfer(key,0,target_stage="clothGen"))

    def test_cloth_continuation_uses_its_own_saved_regions_and_scope(self):
        v=self.v
        run=self.job()
        prompt=run["prompt"][2]
        record={"id":"in.png","m":"skin-and-protection","seam":{"mask":"revised band"}}
        prompt["3"]["inputs"].update(方案="红蓝分区",笔迹=json.dumps(record))
        prompt["8"]=dict(class_type="AtelierClothStage",inputs=dict(原图=["1",0],修改范围=["3",0],
            衣物范围="整个有效红区",手绘边缘=json.dumps({"id":"in.png","maps":{"Canny SDXL":[{"width":2}]}})))
        key=v.capture("cloth",run)
        row=v.save(key,"cloth","")
        with self.assertRaisesRegex(ValueError,"衣物阶段"):
            v.transfer(key,0,target_stage="skinGen")
        tail=v.transfer(key,1,target_stage="clothGen")
        self.assertEqual(tail["scope"],"整个有效红区")
        self.assertEqual(tail["record"]["id"],tail["name"])
        self.assertEqual(tail["record"]["key"],row["images"][1]["sha256"])
        self.assertEqual(tail["record"]["m"],record["m"])
        self.assertEqual(tail["record"]["seam"],record["seam"])
        self.assertEqual(tail["edges"]["id"],tail["name"])
        self.assertEqual(tail["edges"]["maps"]["Canny SDXL"],[{"width":2}])
        self.assertIsInstance(v.transfer(key,1),str)

    def test_siblings_are_explicit_and_git_tracks_the_snapshot(self):
        v=self.v
        key=v.capture("A",self.job())
        self.assertEqual(len(v.catalog()["pending"]),1)
        row=v.save(key,"原图","first pass")
        self.assertEqual(len(row["images"]),2)
        self.assertTrue(row["revision"])
        self.assertEqual(v.save(key,"unused","")["title"],"原图")
        self.assertEqual(git(v.archive,"rev-list","--count","HEAD"),"2")
        self.assertEqual(git(v.code,"branch","--show-current"),"main")
        self.assertEqual(git(v.code,"status","--porcelain"),"")
        files=git(v.archive,"ls-tree","-r","--name-only","HEAD").splitlines()
        self.assertEqual(len(files),6)
        self.assertFalse(any("DO_NOT_EXPORT" in (v.archive/f).read_text(encoding="utf-8")
                             for f in files if f.endswith(".json")))
        self.assertEqual(read(v._path(key)/"manifest.json")["seeds"],["11, 99"])
        for i in (1,0):
            name=v.transfer(key,i)
            source=v.inputs/name
            self.assertEqual(source.read_bytes(),(v.outputs/f"{i}.png").read_bytes())
            child=v.save(v.capture("B"+str(i),self.job(name,2+i)),"revision","")
            self.assertEqual(child["parent"],{"id":key,"index":i})
            source.unlink()
            g=v.restore(child["id"])
            restored=g["nodes"][0]["widgets_values"][0]
            self.assertTrue((v.inputs/restored).is_file())
            self.assertEqual(json.loads(g["nodes"][1]["widgets_values"][1])["id"],restored)
            self.assertEqual(v.capture("B"+str(i),self.job()),child["id"])
        self.assertEqual(len(v.catalog()["versions"]),3)

    def test_discard_and_preflight(self):
        v=self.v
        before=(v.outputs/"0.png").read_bytes()
        k=v.capture("C",self.job())
        v.discard(k)
        v.capture("C",self.job())
        self.assertFalse(v.catalog()["pending"])
        self.assertEqual(v.catalog()["dismissed"],{"workflow":1})
        self.assertEqual((v.outputs/"0.png").read_bytes(),before)
        self.assertEqual(git(v.archive,"rev-list","--count","HEAD"),"1")

    def test_reopened_workflow_matches_settings_links_and_current_input(self):
        v=self.v
        job=self.job()
        graph=job["prompt"][3]["extra_pnginfo"]["workflow"]
        graph["links"]=[[8,1,0,3,0,"IMAGE"]]
        graph["nodes"].append({"id":4,"type":"AtelierSettings","widgets_values":[0.85]})
        saved=v.capture("saved",job)
        v.save(saved,"first","")
        job["prompt"][3]["create_time"]=2
        settings=graph["nodes"][-1]
        settings["widgets_values"]=[1]
        draft=v.capture("other-tab",job)
        self.assertEqual(v.match("xixi",graph),draft)
        settings.update(widgets_values=[0.85],pos=[300,100])
        graph["nodes"].reverse()
        graph["links"][0][0]=31
        self.assertEqual(v.match("xixi",graph),saved)
        self.assertIsNone(v.match("folds",graph))
        self.assertIsNone(v.match("xixi",{**graph,"id":"other"}))
        self.assertIsNone(v.match("xixi",{**graph,"links":[]}))
        Image.new("RGB",(13,9),"green").save(v.inputs/"in.png")
        self.assertIsNone(v.match("xixi",graph))
        self.assertEqual([r["id"] for r in v.catalog()["pending"]],[draft])

    def test_same_settings_require_the_whole_batch_to_be_identical(self):
        v=self.v
        job=self.job()
        graph=job["prompt"][3]["extra_pnginfo"]["workflow"]
        saved=v.capture("saved",job)
        v.save(saved,"first","")
        v.capture("duplicate",self.job(created=2))
        self.assertEqual(v.match("xixi",graph),saved)
        Image.new("RGB",(13,9),"green").save(v.outputs/"1.png")
        latest=v.capture("new-result",self.job(created=3))
        self.assertEqual(v.match("xixi",graph),latest)
        self.assertEqual(len(v.catalog()["pending"]),2)

    def test_invalid_data_never_stages_a_partial_commit(self):
        job=self.job()
        job["status"]["completed"]=False
        self.assertIsNone(self.v.capture("failed",job))
        with self.assertRaises(ValueError):
            self.v.capture("escape",self.job("../outputs/0.png"))
        with self.assertRaises(ValueError):
            self.v.discard("../other")
        self.assertEqual(self.v.catalog()["pending"],[])

    def test_changed_file_does_not_reuse_parent(self):
        v=self.v
        row=v.save(v.capture("old",self.job()),"before","")
        name=v.transfer(row["id"],0)
        Image.new("RGB",(10,10),"green").save(v.inputs/name)
        new=v.save(v.capture("new",self.job(name,3)),"after","")
        self.assertIsNone(new["parent"])


if __name__=="__main__":
    unittest.main()
