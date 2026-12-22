# Character Atelier

涉及 `skinGen`（皮肤生成，重点 B02 选区、B03 范围与轮廓）或 `clothGen`（角色非皮肤部分，通常是衣服）时，先读 [工作流与任务上下文](../Character_Atelier/skinGen-clothGen.md)。当前模板在 `user/default/workflows/`，实现位于 `custom_nodes/character_atelier/`。其他 ComfyUI 任务可跳过。

## 项目用语

提到「获取模型」或「拉取模型」时，从 Hugging Face（`huggingface.co`）、Civitai（`civitai.com`）或 `civitai.red` 获取模型。

提到「抽卡」时，进行多轮生成，每轮只更换随机种子（`seed`），输入图、蒙版、提示词、模型和其余设置全部保持不变。保留各轮产物，供用户人工挑选。

## Git 提交

每次完成功能优化后，都必须在对应的 Git 仓库执行 `git commit`。提交前核对差异，只提交本次优化相关的改动，保留其他未提交的工作。完成后报告提交哈希和摘要。
