"""Run the pinned PixAI v1.0 tagger locally, without Hub access or remote code discovery."""
import base64
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
import torch
from PIL import Image
from safetensors.torch import load_file

# pixai-labs/pixai-tagger-v1.0 revision 9fe10addf9326e292da8a85a98ea74cd91b41771.
# Only import the specific implementation and architecture reviewed for this model.
PINNED = {
    "tagger_pipeline.py": "3431279fdfff234f62664999fc1fe6bb20f1e8756f7435d0e165ebd4456f7fcd",
    "config.json": "f8a19b38661c37dc5fd519f2137be70f6f897972021b4ebc17b7d35a0e27b9dd",
}


def tag(data):
    root = Path(data["directory"])
    for name, digest in PINNED.items():
        if hashlib.sha256((root / name).read_bytes()).hexdigest() != digest:
            raise ValueError("PixAI 配置或推理文件与已核对的 v1.0 版本不匹配。")
    spec = importlib.util.spec_from_file_location("pixai_local", root / "tagger_pipeline.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    torch.set_num_threads(6)
    cfg = module.ViTDetClsConfig.from_json_file(str(root / "config.json"))
    gpu = torch.cuda.is_available() and torch.cuda.mem_get_info()[0] > 3 * 1024**3
    model = module.ViTDetCls(cfg).eval()
    model.load_state_dict(load_file(str(root / "model.safetensors")), strict=True, assign=True)
    with Image.open(io.BytesIO(base64.b64decode(data["image"]))) as image:
        x = module.RescalePadProcessor(size=cfg.img_size).preprocess(image)["pixel_values"]
    with torch.inference_mode():
        if gpu:
            model.cuda()
            x = x.cuda()
        with torch.autocast("cuda", dtype=torch.bfloat16, enabled=gpu):
            prob = model(x)[0].float().sigmoid().cpu()
    chosen = []
    offset = 0
    for name, count in cfg.tags_split:
        if name in ("general", "style"):
            threshold = data["threshold"] if name == "general" else cfg.category_best_threshold[name]
            values = prob[offset:offset+count]
            chosen.extend((values[i].item(), cfg.tags[offset+i]) for i in
                          (values >= threshold).nonzero().flatten().tolist())
        offset += count
    return [name for _, name in sorted(chosen, reverse=True)[:data["tag_count"]]]


if __name__ == "__main__":
    print(json.dumps(tag(json.load(sys.stdin))))
