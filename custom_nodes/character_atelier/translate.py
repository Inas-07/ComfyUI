"""Short-lived text-only Qwen process. Never loads torch or a second OpenMP runtime."""
import json
import os
from pathlib import Path
import re
import sys


def translate(data):
    lib = Path(sys.executable).parent / "Lib/site-packages/torch/lib"
    if os.name == "nt" and lib.is_dir():
        os.environ["PATH"] = str(lib) + os.pathsep + os.environ["PATH"]
        dll_handle = os.add_dll_directory(str(lib))
    from llama_cpp import Llama
    sysmsg = """Translate the user's Chinese description of an adult anime illustration into an English inpainting prompt. Respond with exactly two plain lines.
POS: the visible final state, under 45 words
NEG: 2 to 5 short comma-separated unwanted objects or defects
Honor all quantities, colors, directions, locations and occlusion. Only the requested local area. Keep the requested content. Never add actions, exposure, background, rating or quality tags. No editing instructions. Put any excluded or replaced thing ONLY in NEG. When removing clothing describe the visible replacement. A torn garment does not imply an injury. Do not invent accessories.
Example input: 白袖子撕开一个口，露出前臂，表在破口下方，别有伤。
POS: white sleeve, one jagged opening above the wristwatch, intact forearm skin visible through the tear, frayed white threads
NEG: blood, injury, scars, extra tears
Example input: 一条领带竖直垂下，不要有第二条或弯折。
POS: one straight necktie hanging vertically from the collar
NEG: second tie, bent tie, twisted fabric
"""
    sysmsg += "Use comma-separated English tags and short phrases." if data["tags"] else "Use concise descriptive English phrases."
    user = data["text"].replace("<|", "").replace("|>", "")
    prompt = ("<|im_start|>system\n" + sysmsg + "<|im_end|>\n<|im_start|>user\n"
              + user + "<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n")
    model = Llama(model_path=data["path"], n_gpu_layers=data["layers"], n_ctx=2048,
                  n_threads=6, n_batch=256, verbose=False)
    try:
        out = model.create_completion(prompt=prompt, stop=["<|im_end|>"], temperature=.08,
                                      max_tokens=192, seed=178, repeat_penalty=1.02)
        answer = out["choices"][0]["text"].strip().replace("**", "")
        pair = re.fullmatch(r"POS:\s*(.+?)\s+NEG:\s*(.+)", answer, re.S | re.I)
        if not pair:
            raise ValueError("Qwen 没有返回两行英文，请将中文简化成一句话。")
        return [s.strip() for s in pair.groups()]
    finally:
        model.close()


if __name__ == "__main__":
    print(json.dumps(translate(json.load(sys.stdin))))
