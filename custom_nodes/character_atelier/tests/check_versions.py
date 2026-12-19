"""Run with python_embeded/python.exe -B -s. All commits use a disposable worktree."""
from pathlib import Path
import json
import sys
import tempfile
import unittest

from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from version_store import BRANCH, Versions, git, read


class TestVersions(unittest.TestCase):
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
        self.assertFalse(any("DO_NOT_EXPORT" in (v.archive/f).read_text() for f in files if f.endswith(".json")))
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
