"""Local, append-only image editions. The ComfyUI code checkout is never switched."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import threading
import time
import uuid

from PIL import Image

BRANCH = "atelier/image-versions"
OUTPUTS = {"AtelierSave": "xixi", "AtelierExchange": "folds", "AtelierLayerSave": "layers"}
LABELS = {"xixi": "molotov", "folds": "褶皱控制", "layers": "半透明分层"}
BRUSHES = ("AtelierBrush", "AtelierAdapterBrush", "AtelierFoldCanvas", "AtelierLayerBrush")
STAGES = {"AtelierSkinStage": "skinGen", "AtelierClothStage": "clothGen"}
FAMILIES = {"AtelierILModel": "IL", "AtelierAnimaModel": "ANIMA"}
STAGE_TARGETS = {"skinGen": ("skinGen", "clothGen"), "clothGen": ("clothGen",)}
ID = re.compile(r"[a-f0-9]{32}")
TRANSFER = re.compile(r"Atelier_([a-f0-9-]{36})\.png")
FORMATS = {"PNG": "png", "JPEG": "jpg", "WEBP": "webp", "GIF": "gif", "BMP": "bmp",
           "TIFF": "tiff", "AVIF": "avif"}


def read(file):
    return json.loads(file.read_text(encoding="utf-8"))


def write(file, obj):
    file.parent.mkdir(parents=True, exist_ok=True)
    tmp = file.with_suffix(".tmp-" + uuid.uuid4().hex)
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
                   encoding="utf-8", newline="\n")
    os.replace(tmp, file)


def digest(file):
    with file.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def path_inside(base, relative):
    path = (base / relative).resolve()
    if not path.is_relative_to(base.resolve()) or path == base.resolve():
        raise ValueError("图片路径超出工作目录。")
    return path


def key_for(prompt_id):
    return uuid.uuid5(uuid.NAMESPACE_URL, "atelier-run:" + str(prompt_id)).hex


def workflow_settings(graph):
    """Compare saved controls and wiring, independent of canvas layout and link IDs."""
    nodes = {str(n["id"]): (n["type"], n.get("mode", 0), n.get("widgets_values", []))
             for n in graph["nodes"] if n["type"] not in ("Note", "MarkdownNote")}
    links = {(str(src), out, str(dst), slot)
             for _, src, out, dst, slot, *_ in graph.get("links", [])}
    # Match pre-LoRA previews only for the empty, automatically inserted stack.
    if (nodes.get("9", (None,))[0] in (*FAMILIES, "AtelierStageModel")
            and nodes.get("8", (None,))[0] in STAGES):
        for node in graph["nodes"]:
            if (node["type"] != "Power Lora Loader (rgthree)"
                    or not (node.get("properties") or {}).get("atelierStageLoras")):
                continue
            key = str(node["id"])
            _, mode, values = nodes[key]
            if mode not in (0, 4) or not isinstance(values, list) or any(isinstance(v, dict) and "lora" in v for v in values):
                continue
            path = {("9", 0, key, 0), ("9", 1, key, 1), (key, 0, "10", 0),
                    (key, 1, "11", 0), (key, 1, "12", 0)}
            if {link for link in links if key in (link[0], link[2])} == path:
                del nodes[key]
                links.difference_update(path)
                links.update({("9", 0, "10", 0), ("9", 1, "11", 0), ("9", 1, "12", 0)})
                break
    # Only direct pastes and legacy mixes reproduce the old slider's result.
    # Keep the new contour feather distinct, even when the old mix was 100%.
    for key, (name, mode, controls) in nodes.items():
        if name == "AtelierStageComposite" and isinstance(controls, list) and len(controls) == 6:
            method, scope, pixels, _, _, mix = controls
            if method in ("直接回贴", "旧版混合"):
                nodes[key] = (name, mode, [0 if method == "直接回贴" else mix, scope, pixels])
    # The in-memory upgrade of the split templates must still match old #27 previews.
    if (nodes.get("19", (None,))[0] == "AtelierStageComposite"
            and nodes["19"][2] == [1, "按选区外扩", 5] and nodes.get("8", (None,))[0] in STAGES):
        port = {"AtelierBrush": 2, "AtelierAdapterBrush": 8}.get(nodes.get("3", (None,))[0])
        protection = ("3", port, "19", 6)
        if port is not None and protection in links:
            links.remove(protection)
            nodes["19"] = ("AtelierComposite", nodes["19"][1], [])
    return nodes, links


def same_products(a, b):
    return (a["seeds"] == b["seeds"] and
            [im["sha256"] for im in a["images"]] == [im["sha256"] for im in b["images"]])


def primary_input(prompt):
    for node in prompt.values():
        if node.get("class_type") in BRUSHES:
            link = node["inputs"].get("原图")
            if isinstance(link, list):
                return str(link[0])
    return next((k for k, n in prompt.items() if n["class_type"] == "LoadImage"), None)


def source_info(name, image_dir, output_dir):
    for tag, base in [(" [input]", image_dir), (" [output]", output_dir)]:
        if name.endswith(tag):
            return path_inside(base, name[:-len(tag)])
    return path_inside(image_dir, name)


def copy_image(src, directory, stem, png_only=False):
    if not src.is_file():
        raise ValueError("原图或成品已移动，无法创建完整快照。")
    with Image.open(src) as im:
        ext = FORMATS.get(im.format)
        if not ext or (png_only and ext != "png"):
            raise ValueError("不支持的图片格式。")
        im.verify()
    dst = directory / (stem + "." + ext)
    shutil.copyfile(src, dst)
    return {"file": dst.name, "sha256": digest(dst)}


def git(root, *args, check=True):
    result = subprocess.run(["git", "-C", str(root), *args], shell=False,
                            capture_output=True, text=True, encoding="utf-8", errors="replace",
                            timeout=100, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if check and result.returncode:
        raise RuntimeError("本地 Git 操作失败，待留档内容仍保留。" + result.stderr.strip()[:240])
    return result.stdout.strip()


class Versions:
    def __init__(self, code, archive, state, inputs, outputs):
        self.code, self.archive, self.state, self.inputs, self.outputs = [
            Path(p).resolve() for p in (code, archive, state, inputs, outputs)]
        self.lock = threading.RLock()

    def verify_branch(self):
        if not (self.archive / ".git").exists() or git(self.archive, "branch", "--show-current") != BRANCH:
            raise RuntimeError("找不到本地图片版本工作树或分支不匹配，已保留待留档内容。")
        for base in (self.code, self.archive):
            common = git(base, "rev-parse", "--path-format=absolute", "--git-common-dir")
            if base == self.code:
                expected = Path(common).resolve()
            elif Path(common).resolve() != expected:
                raise RuntimeError("版本分支和代码不在同一仓库中。")

    def _location(self, key, pending):
        if not isinstance(key, str) or not ID.fullmatch(key):
            raise ValueError("版本编号无效。")
        base = self.state if pending else self.archive
        return path_inside(base, ("pending/" if pending else "snapshots/") + key)

    def _path(self, key):
        pending = self._location(key, True)
        return pending if pending.is_dir() else self._location(key, False)

    def _origin(self, name, checksum):
        m = TRANSFER.fullmatch(name)
        if not m:
            return None
        f = self.state / "links" / (m[1] + ".json")
        if not f.is_file():
            return None
        link = read(f)
        if link.get("sha256") != checksum:
            return None
        return link["parent"]

    def capture(self, prompt_id, history, legacy=False):
        """Import one completed Comfy job. No request body can supply filesystem paths."""
        if not history.get("status", {}).get("completed"):
            return None
        _, _, prompt, extra, *_ = history["prompt"]
        saved = [(OUTPUTS[node["class_type"]], img)
                 for k, node in prompt.items() if node.get("class_type") in OUTPUTS
                 for img in history.get("outputs", {}).get(k, {}).get("images", [])
                 if img.get("type") == "output"]
        if not saved:
            return None
        key = key_for(prompt_id)
        with self.lock:
            target = self._location(key, True)
            if self._path(key).exists() or (self.state / "skipped" / key).exists():
                return key
            target.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=self.state) as tmp:
                folder = Path(tmp) / "snapshot"
                folder.mkdir()
                workflow = (extra.get("extra_pnginfo") or {}).get("workflow")
                primary = primary_input(prompt)
                original, inputs, images, seeds = None, [], [], []
                for k, node in prompt.items():
                    if node.get("class_type") not in ("LoadImage", "LoadImageMask"):
                        continue
                    name = node["inputs"].get("image")
                    if not isinstance(name, str):
                        continue
                    src = source_info(name, self.inputs, self.outputs)
                    record = copy_image(src, folder, "input-" + str(len(inputs)))
                    record.update(node=k, name=name)
                    inputs.append(record)
                    if k == primary:
                        original = record
                for n, (_, img) in enumerate(saved):
                    src = path_inside(self.outputs, Path(img.get("subfolder", "")) / img["filename"])
                    r = copy_image(src, folder, "output-" + str(n), True)
                    r["name"] = src.name
                    images.append(r)
                # The execution history omits cached seed nodes. Prefer the
                # actual plan at the save node, then fall back to fixed inputs.
                for field in ("atelier_seeds", "seeds"):
                    for v in history.get("outputs", {}).values():
                        for text in v.get(field, []):
                            if text and str(text) not in seeds:
                                seeds.append(str(text))
                    if seeds:
                        break
                if not seeds:
                    for node in prompt.values():
                        args = node["inputs"]
                        if node["class_type"] == "AtelierSeedList" and args.get("模式") == "使用手填列表":
                            nums = re.findall(r"[0-9]+", str(args.get("种子列表", "")))
                            if nums:
                                seeds.append(", ".join(nums))
                        if node["class_type"] == "AtelierSettings" and isinstance(args.get("固定种子"),int) and args["固定种子"]:
                            seeds.append(str(args["固定种子"]))
                crop = None
                for node in prompt.values():
                    if node.get("class_type") not in BRUSHES:
                        continue
                    args = node["inputs"]
                    if args.get("方案") == "白袖示例":
                        crop = [1259,683,146,246]
                    elif args.get("方案") in ("自己画选区", "红蓝分区") and args.get("笔迹"):
                        try:
                            box = json.loads(args["笔迹"]).get("box")
                            if isinstance(box, list) and len(box)==4 and all(isinstance(p,(int,float)) for p in box):
                                crop = box
                        except (TypeError, ValueError, AttributeError):
                            pass
                origin = self._origin(original["name"], original["sha256"]) if original else None
                kind = saved[0][0]
                meta = dict(id=key, kind=kind, created=extra.get("create_time") or int(time.time()*1000),
                            workflowId=(workflow or {}).get("id"), graph=bool(workflow), legacy=legacy,
                            primary=primary, parent=origin, inputs=inputs, images=images, seeds=seeds, crop=crop)
                for node in prompt.values():
                    if node["class_type"] in STAGES:
                        meta["stage"] = STAGES[node["class_type"]]
                        for detail in prompt.values():
                            if detail["class_type"] in FAMILIES:
                                meta["family"] = FAMILIES[detail["class_type"]]
                                break
                        meta["seeds"] = [str(s["inputs"]["seed"]) for s in prompt.values()
                                         if s["class_type"] == "KSampler" and isinstance(s["inputs"].get("seed"), int)]
                        break
                write(folder / "manifest.json", meta)
                write(folder / "prompt.json", prompt)
                if workflow:
                    write(folder / "workflow.json", workflow)
                os.replace(folder, target)
                return key

    def catalog(self):
        with self.lock:
            dismissed = self.state / "dismissed.json"
            groups = {"dismissed":read(dismissed) if dismissed.exists() else {}}
            revisions = self.state / "revisions.json"
            hashes = read(revisions) if revisions.exists() else {}
            for pending, name in [(True, "pending"), (False, "versions")]:
                base = self.state / "pending" if pending else self.archive / "snapshots"
                rows = []
                for file in base.glob("*/manifest.json"):
                    if not ID.fullmatch(file.parent.name):
                        continue
                    data = read(path_inside(base, file))
                    if not pending and self._location(data["id"], True).exists():
                        continue  # A failed Git write is still pending.
                    if not pending:
                        data["revision"] = hashes.get(data["id"])
                    rows.append(data)
                groups[name] = sorted(rows, key=lambda v: v["created"], reverse=True)
            return groups

    def match(self, kind, workflow):
        """Recover the viewed batch when a reopened graph has no execution output."""
        if not isinstance(workflow, dict) or not workflow.get("id") or kind not in OUTPUTS.values():
            raise ValueError("无效的工作流。")
        try:
            settings = workflow_settings(workflow)
        except (KeyError, TypeError, ValueError) as error:
            raise ValueError("无效的工作流参数。") from error
        with self.lock:
            data = self.catalog()
            rows = data["pending"] + data["versions"]
            checksums = {}
            draft = None
            for row in sorted(rows, key=lambda r: r["created"], reverse=True):
                if not row["graph"] or row["kind"] != kind or row["workflowId"] != workflow["id"]:
                    continue
                # Identical settings can produce different images. Only prefer an older
                # archive over the latest matching draft for the exact same batch content.
                if draft and (not row.get("archived") or not same_products(draft, row)):
                    continue
                snapshot = read(self._path(row["id"]) / "workflow.json")
                if workflow_settings(snapshot) != settings:
                    continue
                # Only resolve filenames recorded by capture, never paths from the request.
                for item in row["inputs"]:
                    name = item["name"]
                    if name not in checksums:
                        src = source_info(name, self.inputs, self.outputs)
                        checksums[name] = digest(src) if src.is_file() else None
                    if checksums[name] != item["sha256"]:
                        break
                else:
                    if row.get("archived"):
                        return row["id"]
                    draft = row
            return draft["id"] if draft else None

    def save(self, key, title, note):
        with self.lock:
            pending = self._location(key, True)
            dest = self._location(key, False)
            if not pending.is_dir():
                if dest.is_dir():
                    return read(dest / "manifest.json")
                raise ValueError("待留档记录不存在。")
            if not isinstance(title, str) or not isinstance(note, str) or len(title)>120 or len(note)>4000:
                raise ValueError("名称最多 120 字，注释最多 4000 字。")
            self.verify_branch()
            data = read(pending / "manifest.json")
            title = " ".join(title.split()) or data.get("stage", LABELS[data["kind"]]) + " · " + time.strftime(
                "%Y-%m-%d %H%M%S", time.localtime(data["created"]/1000))
            data.update(title=title, note=note.strip(), archived=int(time.time()*1000))
            rel = "snapshots/" + key
            tracked = git(self.archive, "ls-tree", "--name-only", "HEAD", "--", rel)
            if not tracked:
                if dest.exists():
                    if not (dest / "manifest.json").exists() or read(dest / "manifest.json")["id"] != key:
                        raise ValueError("目标版本目录已存在，请检查工作树。")
                else:
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    with tempfile.TemporaryDirectory(dir=self.state) as tmp:
                        staging = Path(tmp) / "ready"
                        shutil.copytree(pending, staging)
                        os.replace(staging, dest)
                write(dest / "manifest.json", data)
                git(self.archive, "add", "--force", "--", rel)
                git(self.archive, "commit", "--only", "-m", "image: " + title,
                    "-m", "Atelier-Version: " + key, "--", rel)
            data = read(dest / "manifest.json")
            hashes = self.state / "revisions.json"
            revisions = read(hashes) if hashes.exists() else {}
            revisions[key] = git(self.archive, "log", "-1", "--format=%h", "--", rel)
            write(hashes, revisions)
            data["revision"] = revisions[key]
            shutil.rmtree(pending)
            return data

    def discard(self, key):
        with self.lock:
            pending = self._location(key, True)
            if not pending.is_dir() or self._location(key, False).exists():
                raise ValueError("该记录已留档或正在等待 Git 重试。")
            meta = read(pending / "manifest.json")
            scope = meta.get("workflowId") or meta["kind"]
            file = self.state / "dismissed.json"
            dismissed = read(file) if file.exists() else {}
            dismissed[scope] = max(dismissed.get(scope, 0), meta["created"])
            write(file, dismissed)
            flag = self.state / "skipped" / key
            flag.parent.mkdir(parents=True, exist_ok=True)
            flag.touch()
            shutil.rmtree(pending)  # Only the generated private staging copy.

    def _file(self, directory, item):
        src = path_inside(directory, item["file"])
        if not src.is_file() or src.suffix[1:] not in FORMATS.values():
            raise ValueError("图片文件不存在。")
        return src

    def asset(self, key, index, source=False):
        with self.lock:
            folder = self._path(key)
            data = read(folder / "manifest.json")
            items = data["inputs" if source else "images"]
            if type(index) is not int or not 0 <= index < len(items):
                raise ValueError("图片编号无效。")
            return self._file(folder, items[index])

    def _copy_input(self, folder, item, parent):
        source = self._file(folder, item)
        if digest(source) != item["sha256"]:
            raise ValueError("版本中的图片已变化，请检查 Git 工作树。")
        uid = str(uuid.uuid4())
        name = "Atelier_" + uid + source.suffix
        with source.open("rb") as src, (self.inputs / name).open("xb") as dst:
            shutil.copyfileobj(src, dst)
        if parent:
            write(self.state / "links" / (uid + ".json"), {"parent":parent, "sha256":item["sha256"]})
        return name

    def transfer(self, key, index, carry_skin=False, target_stage=None):
        with self.lock:
            folder = self._location(key, False)
            if self._location(key, True).exists():
                raise ValueError("请先留档，再从成品发起续修。")
            data = read(folder / "manifest.json")
            if type(index) is not int or not 0 <= index < len(data["images"]):
                raise ValueError("只能选一张已有成品。")
            if target_stage is None and not carry_skin:
                return self._copy_input(folder, data["images"][index], {"id":key,"index":index})
            origin = data.get("stage")
            if target_stage is None:  # Previously opened clients send only carrySkin.
                target_stage = "clothGen"
            if target_stage not in STAGE_TARGETS.get(origin, ()):
                raise ValueError("请从皮肤阶段续修皮肤或转到衣物。衣物阶段只能继续修衣物。")
            # Read the actual run, never the brush currently open in another tab.
            prompt = read(folder / "prompt.json")
            stages = [n["inputs"] for n in prompt.values() if STAGES.get(n["class_type"]) == origin]
            if len(stages) != 1:
                raise ValueError("无法确认所选成品对应的分步选区。")
            stage = stages[0]
            link = stage.get("修改范围")
            brush = prompt.get(str(link[0]),{}).get("inputs",{}) if isinstance(link,list) and link else {}
            if brush.get("方案") != "红蓝分区" or brush.get("原图") != stage.get("原图") or not brush.get("笔迹"):
                raise ValueError("请使用已应用的红蓝分区，并将 02 和 03 连接到同一张输入图。")
            record = json.loads(brush["笔迹"])
            edges = json.loads(stage["手绘边缘"]) if stage.get("手绘边缘") else None
            name = self._copy_input(folder, data["images"][index], {"id":key,"index":index})
            record["id"] = name
            record["key"] = data["images"][index]["sha256"]
            record.pop("savedAt", None)
            if edges:
                edges["id"] = name
            carry = {"name":name, "record":record, "edges":edges}
            if origin == target_stage and "保护绿色" in brush:
                carry["protectGreen"] = brush["保护绿色"]
                # Direct handoff into an open canvas skips the on-load IL migration.
                # Only old IL skin jobs had the stock #73 between #81 and the sampler.
                if (origin == "skinGen" and data.get("family") == "IL"
                        and prompt.get("73", {}).get("class_type") == "AtelierSkinReference"
                        and prompt["73"]["inputs"].get("局部皮肤") == ["81", 2]
                        and prompt.get("15", {}).get("inputs", {}).get("model") == ["73", 0]
                        and prompt.get("14", {}).get("inputs", {}).get("mask") == ["73", 1]):
                    carry["protectGreen"] = True
            if target_stage == "clothGen":
                carry["scope"] = stage.get("衣物范围","仅红蓝交叠") if origin == "clothGen" else "仅红蓝交叠"
            return carry

    def restore(self, key):
        with self.lock:
            folder = self._path(key)
            meta = read(folder / "manifest.json")
            if not meta["graph"]:
                raise ValueError("该任务仅有 API 参数，没有可打开的画布。")
            graph = read(folder / "workflow.json")
            nodes = {str(n["id"]): n for n in graph["nodes"]}
            for item in meta["inputs"]:
                old = item["name"]
                src = source_info(old, self.inputs, self.outputs)
                primary = item["node"] == meta["primary"]
                if src.is_file() and digest(src)==item["sha256"] and (
                        not primary or self._origin(old, item["sha256"]) == meta["parent"]):
                    continue
                name = self._copy_input(folder, item, meta["parent"] if primary else None)
                nodes[item["node"]]["widgets_values"][0] = name
                if primary:
                    for n in graph["nodes"]:
                        if n["type"] in STAGES and n["widgets_values"][-1]:
                            lines = json.loads(n["widgets_values"][-1])
                            lines["id"] = name
                            n["widgets_values"][-1] = json.dumps(lines, ensure_ascii=False)
                        if n["type"] in BRUSHES and n["widgets_values"][1]:
                            raw = json.loads(n["widgets_values"][1])
                            raw["id"] = name
                            n["widgets_values"][1] = json.dumps(raw, ensure_ascii=False)
            graph["id"] = str(uuid.uuid4())
            return graph
