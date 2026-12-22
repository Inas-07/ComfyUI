"""A4's native three-slot renderer has its own tokenizer, imports and CUDA cache."""
from pathlib import Path
import os
import subprocess
import sys
import tempfile

import numpy as np
import torch
import torch.nn.functional as F


def transfer(content, reference, seed, steps):
    import comfy.model_management as mm
    import folder_paths

    # This runtime uses a fixed task prompt and Base 1.0. Keep the first pass's
    # text, base, sampler and noise mask intact. Never unmask the final paste.
    runtime = Path(__file__).resolve().parents[3] / "Character_Atelier" / "adapter_nodes" / "a4"
    if not (runtime / "__init__.py").is_file():
        raise FileNotFoundError("缺少 A4 的原生运行时 Character_Atelier/adapter_nodes/a4")
    files = [folder_paths.get_full_path_or_raise(kind, name) for kind, name in (
        ("diffusion_models", "anima-base-v1.0.safetensors"), ("vae", "qwen_image_vae.safetensors"),
        ("text_encoders", "qwen_3_06b_base.safetensors"), ("loras", "lora84_010788.safetensors"))]
    device = mm.get_torch_device()
    if device.type != "cuda":
        raise RuntimeError("A4 需要支持 BF16 的 NVIDIA 显卡。")
    mm.unload_all_models()
    mm.soft_empty_cache()
    with tempfile.TemporaryDirectory(prefix="atelier-a4-") as tmp:
        np.savez(Path(tmp)/"input.npz", content=content.cpu().numpy(), style=reference.cpu().numpy())
        command = [sys.executable, "-B", "-X", "utf8", str(Path(__file__).resolve()), str(runtime),
                   tmp, str(device), str(int(seed)), str(int(steps)), *files]
        options = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
        with subprocess.Popen(command, **options) as proc:
            try:
                while proc.poll() is None:
                    mm.throw_exception_if_processing_interrupted()
                    try:
                        proc.wait(timeout=.5)
                    except subprocess.TimeoutExpired:
                        pass
            finally:
                if proc.poll() is None:
                    proc.terminate()
            if proc.returncode:
                raise RuntimeError(f"A4 风格迁移失败，子进程退出码 {proc.returncode}，请查看 ComfyUI 日志。")
        out = torch.from_numpy(np.load(Path(tmp)/"output.npy", allow_pickle=False))
    h, w = content.shape[1:3]
    side = out.shape[1]
    rh, rw = round(h*side/max(h, w)), round(w*side/max(h, w))
    y, x = (side-rh)//2, (side-rw)//2
    area = out[:, y:y+rh, x:x+rw].movedim(-1, 1)
    return F.interpolate(area, (h, w), mode="bilinear", align_corners=False).movedim(1, -1)


if __name__ == "__main__":
    runtime, tmp, device, seed, steps, *files = sys.argv[1:]
    sys.path.insert(0, str(Path(runtime).parent))
    import a4
    with np.load(Path(tmp)/"input.npz", allow_pickle=False) as data:
        image, info = a4.AnimaNativeStyleTransfer().generate(
            torch.from_numpy(data["content"]), torch.from_numpy(data["style"]), *files,
            "", "", device, "pad", 0, int(seed), int(steps))
    print(info, flush=True)
    np.save(Path(tmp)/"output.npy", image.cpu().numpy(), allow_pickle=False)
