# 分步重绘的图像参考

在 ComfyUI 工作流根目录打开 `skinGen-IL`、`clothGen-IL`、`skinGen-ANIMA` 或 `clothGen-ANIMA`。原版 skinGen 和 clothGen 仍使用旧节点。

## 在六份分步工作流中使用 LoRA

原版、IL、ANIMA 的皮肤和衣物工作流都有独立的 LoRA 设置。重启 ComfyUI 后端并刷新网页，重新打开工作流。需要已安装并启用的 `rgthree-comfy` 中的 `Power Lora Loader (rgthree)`。旧画布打开时在内存中接线，保存后记住设置。已有自定义模型或 CLIP 连线时跳过自动接入。

1. 在 C 区 #9 选择底模，点「LoRA 库」。在「当前可用」中直接打开一个或多个文件的开关。首次选用会自动加入 #84，初始强度 0.7。
2. 打开库顶部或 #9 的「LoRA 总开关」即可生效。两处开关同步。新接入的画布默认关闭，关闭时跳过 #84，保留每行的选择和强度。再次开启就会恢复之前的组合。旧画布已保存的 #84 沿用原启用或旁路状态。
3. 在 #84 调整各行强度，右键可移除或调整顺序。有触发词时填入 04 的目标描述。也可从 #84「Add Lora」只添加文件，之后再开行首开关。「Toggle All」会改动每一行的选择，临时停用整组请用 #9 总开关。

新文件放入 `ComfyUI/models/loras/` 或其子目录后，打开「LoRA 库」或点「重新检查」。页面可见时每 15 秒自动检查一次。只列出当前底模能完整匹配的常规 `.safetensors` 权重。「未通过」显示其他底模、缺失文件或不匹配的原因。结构匹配不能保证画面效果。

在 #9 下拉框切换底模时，不匹配的行会关闭，文件名和强度保留。切回后可手动重新开启。LoRA 同时接入渐变降噪前的模型和正负提示词的 CLIP 编码。采样参数、蒙版和图像参考保持独立。ANIMA 的 SnapRef 和 A4 专用文件仍在 #81 选择，#84 只影响第一遍生成。跨阶段转到衣物时使用衣物模板自身的 LoRA 设置。

### 给 LoRA 备注名字和源下载地址

点 #84 文件名右侧的「备注」，或在 #9「LoRA 库」里点对应文件的「备注」。备注名和源下载地址可只填一项。地址支持 HTTP 和 HTTPS，点「打开来源」可在新标签页访问。点「保存」立即生效，无需另存工作流。清空两项后保存即可删除该文件的备注。

节点行会在原文件名前显示备注名。「LoRA 库」可按备注名、文件名或子目录搜索。当前 ComfyUI 用户的所有 `Power Lora Loader (rgthree)` 节点按 LoRA 相对路径共用备注，包括已有工作流和新加的行。不同目录下的同名文件各自独立，移动或改名后需重新备注。开关和强度仍随各工作流保存。

备注单独保存在 `ComfyUI/user/<用户目录>/character_atelier/lora-notes.json`，不会随工作流或生成请求导出。建议保存不含访问令牌的模型页面链接。

## 画布操作

| 位置 | 功能 |
| --- | --- |
| 02 · #3 | skinGen-IL 的绿色只标记取样位置，重绘范围由红蓝分区决定。clothGen-IL 和两份 ANIMA 仍在 02 设置「保护绿色」。 |
| 03 · #8 | 控制裁切、采样与回贴。衣物可在蓝带和整个有效红区间切换。 |
| 图像参考 · #81 | 「启用」与强度只控制适配器。皮肤默认读取本轮 01 的完整绿色选区，衣物默认读取 03 的局部原图。可切换来源。 |
| 参考来源预览 · #83 | 预览正在使用或关闭前选定的参考内容。绿色来源为空时显示黑色并跳过适配器。 |
| 底模 · #9 | IL 可选 WAI、NoobAI 和 IL-V5。Anima 可选 Base 1.0、B1、B2。选择不同参考时重新载入，避免上一种适配器修改过的注意力层污染本轮。 |
| 05 · #66 | IL 用 Canny SDXL。Anima 通过 Kawai 补全读取局部原图和遮罩，把 03 的轮廓线作为可见上下文。强度 0 关闭。 |
| 06 · #15 | 切换底模不会自动改采样参数。B2 若要按加速预设运行，手动设置 CFG 1 和 8–12 步。 |
| 回贴 · #19 | 在还原尺寸后选择「选区羽化」「直接回贴」或「旧版混合」。节点下方显示生效范围。 |
| 07 · #20 | 同阶段续修沿用该版本的开关值。旧版 skinGen-IL 迁移时默认允许回贴红绿重叠处。跨阶段续修采用同系列衣物模板的保护设置。 |
| #82 | 仅 A4 启动解码后的二次迁移。其余选择原样通过。 |

### skinGen-IL 在低 CFG 下保持轮廓

重启后端、强制刷新页面并重开工作流。标准 skinGen-IL 的 05 会多出「轮廓CFG」，默认 **5.5**。打开时保留原来的强度、起止比例和 06 全部设置。保存后记住轮廓值。其他五份工作流、旧 API 图以及改过控制模型或相关连线的画布沿用原方式。

先看 #25，确认 03 的自动线和手绘线位置正确。可从 05 强度 **1**、开始 **0**、结束 **1**，06 CFG **2.5～3** 试起。看 #27 里的衣缘和肤色。线条太硬时调低「轮廓CFG」。设为 **0** 仅停用补强，05 强度设为 **0** 关闭整个 Canny 引导。

在 05 生效区间内，若 06 CFG 低于「轮廓CFG」，每步额外算一次去掉本次 Canny 的正向预测。两次正向预测的差只在控制线附近补回，补强幅度随距离增加而减小。06 的 CFG 仍控制整体采样，负向分支也沿用原设置。补强会增加耗时，不会修改 03 的控制图、采样遮罩或 #19 的回贴范围。不同底模、种子和参考图的贴线程度及亮度仍会变化。

### skinGen-IL 让同一块皮肤既提供参考又参与重绘

1. 在 02 用红色圈定重绘范围，蓝带留给衣物。把原图里希望参考的皮肤涂绿。红绿重叠且没有蓝色的部分参与重绘，单独绿色只提供参考。
2. 在 C 区 04 下方的「#81 图像参考 · IL IP-Adapter」启用「原图绿色选区」。#83 预览本轮 01 的绿色取样，#9 把它交给 S1。#81 原样传递 03 的采样遮罩，包括采样扩边。无绿色、强度为 0 或关闭 #81 时跳过该参考。
3. #19 的「保护绿色」默认关闭，红绿重叠处会贴回生成结果。打开后仅在回贴的最后一步保留所有绿色原像素。开关不影响裁切、控制图、IP-Adapter、#27 局部生成或绿区外的羽化。无论开关如何，红区外的绿色和原图透明度都保留。

重启后端、强制刷新页面并重开画布。旧版标准 skinGen-IL 自动升级，旧 02 的保护开关和 #73 额外自注意力参考不再参与生成。新版保存后记住 #19 的选择。自定义改线的 #73 不会自动移除。原版 skinGen 仍使用自己的 #73。

skinGen 重绘有效红区内没有蓝色的部分。clothGen 默认重绘红蓝交叠处，选择「整个有效红区」可重画整片衣物。

绿色参考和最终回贴使用不同的遮罩。先从 01 提取绿色所指的 RGB，丢弃面积小于最大连通块千分之一的小点。用最近的有效样本补齐空洞和方形边缘，缩放到 448 × 448。取参考不受 03 裁切框或「保护绿色」限制，参考权重不会扩大回贴范围。换图或续修后按新输入重新取样。

## #19 回贴方式

原版、IL 和 ANIMA 的六份分步画布共用这组参数。重启后端并刷新页面后，打开旧画布会自动更新 #19 并接入 02 的绿色保护。切换模式时会隐藏暂不生效的参数，切回来仍保留各自的数值。

| 回贴模式 | 参数和适用场景 |
| --- | --- |
| 选区羽化 | 沿当前阶段最终选区的边界渐变，包括红蓝交界。默认向内 5 个原图像素，严格保留选区外的原图。向外保留选区内的生成结果，在外侧渐变。双向在内外两侧各过渡指定宽度，例如宽度 5 时共约 10 像素。 |
| 直接回贴 | 保留 #17 还原后的生成像素。「按选区外扩」默认 5 个原图像素，0 只贴当前选区。「整个局部框」包含 03 周边留白，忽略外扩值，可能改变附近衣饰的细节。 |
| 旧版混合 | 复现上一版的羽化占比。1 沿用 03 旧羽化，0 直贴，0.25 表示直贴占 75%、旧羽化占 25%。仅此模式使用 03 的「羽化」和「皮肤内羽化」。 |

如果 #27 的过渡自然，成品衣缘有锯齿，可固定 06 的种子，试「选区羽化 → 向外 → 5」。要给下一步保留蓝带，选向内羽化或直接回贴并设按选区外扩 0 像素。向外、双向、外扩和整框都可能覆盖相邻分区。窄小选区的向内羽化宽度过大时，生成细节会变淡。所有方式都止于局部框，保留受保护绿色、全透明像素及原图 Alpha。

03 的「采样扩边」以局部图像素为单位，决定模型生成多宽。#19 仅改变已有结果的回贴范围，外扩不会生成新细节。

之前保存的三参数 #19 画布会按占比自动选择模式。0 转为直接回贴，1 转为新版选区羽化，中间值或外接占比转为旧版混合。如需复现之前占比 1 的结果，选择旧版混合并设为 1。旧 API 使用 `AtelierComposite` 或省略 `AtelierStageComposite` 的「回贴模式」时继续执行旧逻辑。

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
