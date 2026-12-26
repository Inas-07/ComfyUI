"""Character Atelier nodes and their in-canvas controls."""
from server import PromptServer
from .retouch import NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS, bind_skin_references
from . import segmentation  # Register the local interactive mask endpoint.
from .folds import NODES as FOLD_NODES
from .mask_nodes import MASK_NODES
from .layer_nodes import NODES as LAYER_NODES
from .transitions import NODES as TRANSITION_NODES
from .stages import NODES as STAGE_NODES
from .adapters import NODES as ADAPTER_NODES
from . import version_routes  # Local image history and snapshot routes.
from . import lora_catalog  # Local LoRA checks for molotov and the split workflows.

PromptServer.instance.add_on_prompt_handler(bind_skin_references)

for cls, title in FOLD_NODES + MASK_NODES + TRANSITION_NODES + LAYER_NODES + STAGE_NODES + ADAPTER_NODES:
    key = "Atelier" + cls.__name__
    NODE_CLASS_MAPPINGS[key] = cls
    NODE_DISPLAY_NAME_MAPPINGS[key] = "立绘 · " + title

WEB_DIRECTORY = "./web"
__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
