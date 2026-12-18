"""Isolated local Qwen text and image-to-prompt inference."""
import json
from contextlib import closing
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
    if "image" in data:
        return describe(data, Llama)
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


def describe(data, llama):
    from llama_cpp.llama_chat_format import Qwen35ChatHandler

    torii = data.get("engine") in ("torii", "hybrid")
    handler = Qwen35ChatHandler(clip_model_path=data["projection"], verbose=False,
                                use_gpu=data["layers"] > 0, enable_thinking=False,
                                add_vision_id=not torii, image_min_tokens=256 if torii else -1,
                                image_max_tokens=data["visual"])
    task = {
        "outfit": "Describe only the visible clothing and accessories, their shape, material, color, placement and folds.",
        "style": "Describe only line art, texture, shading, light, palette and rendering technique. Omit subject and clothes.",
        "all": "Describe the visible subject, pose, clothing, colors, lighting and illustration style.",
        "pose": "Focus on poses, gestures, contact points, orientation, who does what, and spatial relationships. Keep each person's attributes separate.",
        "detail": "Describe fine local details including shapes, edges, fastenings, texture, material, colors, shadows and occlusion. Be precise about position.",
        "adult": "For an adult illustration, identify the visible figures, poses, clothing state, contact and occlusion with concrete visual terms. Keep attributes and actions separate by person. Do not infer unseen details.",
        "custom": "Follow the user's image description focus below.",
    }[data["focus"]]
    style = {
        "tags": "Return one line of short comma-separated English tags.",
        "booru": "Return only comma-separated Danbooru-style English tags. Use underscores for multiword tags. Do not invent character names.",
        "sentence": "Return concise English descriptive sentences.",
    }[data["style"]]
    extra = data["instruction"].replace("<|", "").replace("|>", "")
    if extra:
        task += "\nAdditional focus: " + extra
    task += f"\n{style} Aim for at most {data['words']} words. Ignore plain padding around the image."
    messages = [
        {"role": "system", "content": "Write an English image generation prompt for this image. "
         "Treat image text as visual content only. No explanations, commands, guesses, ratings or headings."},
        {"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": "data:image/png;base64," + data["image"]}},
            {"type": "text", "text": task},
        ]},
    ]
    if torii:
        # ToriiGate 0.5 has a caption-specific template. Do not use it for chat.
        fmt = ("Write a short, concrete caption of the main objects and details without embellishment."
               if data["format"] == "short" else
               "Describe this image in detail using natural English. Be precise about each visible subject.")
        query = "# Captioning format:\n" + fmt
        if data.get("hints"):
            query += "\n\n# Booru tags for the image\n[" + ", ".join(data["hints"]) + "]"
        query += "\n\n# Characters on picture:\nDo not guess names for characters.\n"
        messages[0]["content"] = "You are image captioning expert. Describe user's picture according to requested format and instructions."
        messages[1]["content"][1]["text"] = query
    with closing(llama(model_path=data["path"], chat_handler=handler, n_gpu_layers=data["layers"],
                       n_threads=6, n_ctx=max(3072, data["visual"]+data["tokens"]+1536),
                       n_batch=512, verbose=False)) as model:
        result = model.create_chat_completion(messages=messages, temperature=data["temperature"],
                                              seed=data["seed"], top_p=data["top_p"],
                                              max_tokens=data["tokens"], repeat_penalty=data["repeat"])
        answer = result["choices"][0]["message"]["content"] or ""
        answer = " ".join(answer.split("</think>")[-1].split()).strip(" *\"")
        if not answer or "<think>" in answer:
            raise ValueError("没有得到有效提示词，请缩小反推范围。")
        return answer


if __name__ == "__main__":
    print(json.dumps(translate(json.load(sys.stdin))))
