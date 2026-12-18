"""Character Atelier nodes and their in-canvas controls."""
from .retouch import NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS
from . import segmentation  # Register the local interactive mask endpoint.

WEB_DIRECTORY = "./web"
__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
