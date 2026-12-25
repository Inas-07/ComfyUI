# 分步重绘的图像参考

在 ComfyUI 工作流根目录打开 `skinGen-IL`、`clothGen-IL`、`skinGen-ANIMA` 或 `clothGen-ANIMA`。原版 skinGen 和 clothGen 仍使用旧节点。

## 画布操作

| 位置 | 功能 |
| --- | --- |
| 02 · #3 | 「保护绿色」默认关闭。红区内的绿色按红蓝分区重绘。开启后保留所有绿色原像素。默认回贴只改阶段有效区，#19 直贴可以越过选区。 |
| 03 · #8 | 控制裁切、采样与回贴。衣物可在蓝带和整个有效红区间切换。 |
| 图像参考 · #81 | 「启用」与强度只控制适配器。皮肤默认读取本轮 01 的完整绿色选区，衣物默认读取 03 的局部原图。可切换来源。 |
| 参考来源预览 · #83 | 预览正在使用或关闭前选定的参考内容。绿色来源为空时显示黑色并跳过适配器。 |
| 底模 · #9 | IL 可选 WAI、NoobAI 和 IL-V5。Anima 可选 Base 1.0、B1、B2。选择不同参考时重新载入，避免上一种适配器修改过的注意力层污染本轮。 |
| 05 · #66 | IL 用 Canny SDXL。Anima 通过 Kawai 补全读取局部原图和遮罩，把 03 的轮廓线作为可见上下文。强度 0 关闭。 |
| 06 · #15 | 切换底模不会自动改采样参数。B2 若要按加速预设运行，手动设置 CFG 1 和 8–12 步。 |
| 回贴 · #19 | 在还原尺寸后选择直贴、羽化或混合。看节点下方说明确认当前生效范围。 |
| 07 · #20 | 跨阶段续修采用同系列衣物模板的保护设置。同阶段续修保留所选版本保存的开关值。 |
| #73 | 仅 skinGen-IL 保留旧的框内自注意力参考。设 0 可关。已允许重绘的绿色不进入该节点的特征参考。 |
| #82 | 仅 A4 启动解码后的二次迁移。其余选择原样通过。 |

要让一块绿色同时提供参考并参与重绘，在 02 用红色覆盖它，并在 #81 选择「原图绿色选区」。skinGen 重绘红区内没有蓝色的部分。clothGen 默认重绘红蓝交叠处，包括三色重叠处。选择「整个有效红区」可重画整片衣物。旧画布如果已开启「保护绿色」，需手动关闭一次。

绿色参考和最终回贴使用不同的遮罩。先从 01 提取绿色所指的 RGB，丢弃面积小于最大连通块千分之一的小点。用最近的有效样本补齐空洞和方形边缘，缩放到 448 × 448。取参考不受 03 裁切框或「保护绿色」限制，参考权重不会扩大回贴范围。换图或续修后按新输入重新取样。

## #19 回贴方式

原版、IL 和 ANIMA 的六份分步画布共用这组参数。重启后端并刷新页面后，打开旧画布会自动更新 #19 并接入 02 的绿色保护。保存画布可记住当前参数。旧 API 提示仍可沿用 `AtelierComposite`，从更新后的画布导出 API 可得到 `AtelierStageComposite`。

| 参数 | 作用 |
| --- | --- |
| 羽化占比 | 默认 1，完全沿用 03 的羽化和阶段范围。0 直接采用 #17 还原到原尺寸的局部像素。0.25 表示直贴占 75%、原羽化结果占 25%。 |
| 直贴范围 | 占比小于 1 时生效。「按选区外扩」从当前阶段有效区开始。「整个局部框」包含 03 周边留白，忽略外扩像素，可能改变衣饰等细节。 |
| 外扩像素 | 默认 5，按原图像素计。0 严格限制在当前选区。正值向外覆盖，最多到局部框边缘。 |

想保留 #27 的自然过渡，可固定 06 的种子，先试 0、按选区外扩、5 像素。外扩和整框可能覆盖其他分区，例如皮肤阶段的蓝带。要严格保留其他分区，设为按选区外扩 0 像素，或将羽化占比调回 1。所有方式都保留受保护绿色、全透明像素和原图 Alpha。

03 的「采样扩边」以局部图像素为单位，决定模型生成多宽。#19 仅改变已有结果的回贴范围，外扩不会生成新细节。

## 环境与模型

本次验证使用 ComfyUI 0.22.0、Python 3.13、PyTorch 2.11 和 12 GB RTX 4070 Ti。模型相对路径以 `ComfyUI/models` 为根。插件和权重在本机单独安装，不随工作流 JSON 分发。

| 选择 | 依赖文件或目录 | 来源 |
| --- | --- | --- |
| S1 | `ipadapter/FurStyleIPAdapterV1.safetensors` | [NoobAI 风格版](https://huggingface.co/r3gm/noob-ipa/tree/main/model_G) 的 `styleIpadapterFor_v10.safetensors` |
| V1 | `clip_vision/CLIP-ViT-bigG-14-laion2B-39B-b160k.safetensors` | [SDXL 图像编码器](https://huggingface.co/h94/IP-Adapter/tree/main/sdxl_models/image_encoder) 的 `model.safetensors` |
| A1 | `loras/snapref_v3.safetensors` | [SnapRef v3](https://huggingface.co/0ppxnhximxr/snapref-v3) |
| A2 | `loras/snapref_v2s_pre1.safetensors` | [SnapRef v2s](https://huggingface.co/0ppxnhximxr/snapref-v2s) |
| A3 | `ipadapter/ip_adapter-Character_Reference-10.safetensors`，另有 `siglip2/siglip2-base-patch16-512/` | [LuciferTC](https://huggingface.co/LuciferTC/Anima-IP-Adapter) 和 [SigLIP2](https://huggingface.co/google/siglip2-base-patch16-512) 的 model.safetensors、config.json、preprocessor_config.json |
| A4 | `loras/lora84_010788.safetensors` | [Anima 双图风格迁移](https://huggingface.co/lightlanguang/Anima-Single-LoRA-Style-Transfer-10788) |
| Base、B1、B2 | `diffusion_models/` 下的 `anima-base-v1.0.safetensors`、`anima-aesthetic-v1.1.safetensors`、`anima-turbo-v1.2b.safetensors` | [CircleStone Labs](https://huggingface.co/circlestone-labs/Anima/tree/main/split_files/diffusion_models) |
| Anima 共用 | `text_encoders/qwen_3_06b_base.safetensors`、`vae/qwen_image_vae.safetensors`、`controlnet/anima_kawai_inpaint_lllite.safetensors` | [Anima](https://huggingface.co/circlestone-labs/Anima)、[Kawai](https://huggingface.co/kawaimasa/Anima_Kawai_Inpaint_ControlNet-LLLite) |

安装节点后重启 ComfyUI 并刷新浏览器。S1 使用 Manager 提供的 [ComfyUI-ExtendIPAdapterClipVision](https://github.com/vahlok-alunmid/ComfyUI-ExtendIPAdapterClipVision/tree/c7954dc18ed560cb36679937b5038367fbfc18fb)。A1、A2 共用 [SnapRef v3 的 comfyui/snapref](https://huggingface.co/0ppxnhximxr/snapref-v3/tree/b956e7786a0fe55ce3f02178dcb75015c2369932/comfyui/snapref)，放在 `custom_nodes/SnapRef`，使用 Style 模式。本机旧版 compute_qkv 接口只在这四份模板的 Anima 载入节点内适配。A3 使用 [ComfyUI-Anima_IP-Adapter](https://github.com/LuciferTC9527/ComfyUI-Anima_IP-Adapter/tree/6b77cd0c367d76402174ace2be50d3cb6aa77855)。05 通过已有 `atelier_skin_lab/kawai` 调用 [ComfyUI-Anima-LLLite](https://github.com/kohya-ss/ComfyUI-Anima-LLLite/tree/b7495bd8eb876e334509976896702484ed19cdbb)。

A4 需要将上游 [comfyui_node](https://github.com/lightlanguage1/anima-single-lora-style-transfer/tree/0dd138f51e9f27e17e72e6f7a06e181c8c970f61/comfyui_node) 的完整内容放在便携包根目录的 `Character_Atelier/adapter_nodes/a4/`，包括 runtime 和 native_support。采用独立进程隔离依赖与显存，使用 06 的种子、步数、局部解码结果和所选参考图。其第二遍使用固定任务提示词、Anima Base 1.0 和 1024 × 1024 补边，强度按 0–1 混合。正式回贴仍经 17 和 19 节点裁限。
