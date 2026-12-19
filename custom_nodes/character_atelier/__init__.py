"""Character Atelier nodes and their in-canvas controls."""
from .retouch import NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS
from . import segmentation  # Register the local interactive mask endpoint.
from .folds import NODES as FOLD_NODES
from .mask_nodes import MASK_NODES
from .transitions import NODES as TRANSITION_NODES
from . import version_routes  # Local image history and snapshot routes.

for cls, title in FOLD_NODES + MASK_NODES + TRANSITION_NODES:
    key = "Atelier" + cls.__name__
    NODE_CLASS_MAPPINGS[key] = cls
    NODE_DISPLAY_NAME_MAPPINGS[key] = "立绘 · " + title

WEB_DIRECTORY = "./web"
__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
