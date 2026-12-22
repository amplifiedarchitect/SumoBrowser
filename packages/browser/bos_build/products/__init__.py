"""Product registry: Sumo is the one product.

A product is products/<id>/product.py with a ProductDescriptor.define() call
(plus its ServerBundle definitions), registered below.
"""

from typing import Dict

from ..core.products import ProductDescriptor
from .sumo.product import SUMO_PRODUCT

DEFAULT_PRODUCT_ID = SUMO_PRODUCT.id

PRODUCTS: Dict[str, ProductDescriptor] = {SUMO_PRODUCT.id: SUMO_PRODUCT}

# Bundles with their own update feeds: none. Sumo's server ships inside the
# browser and updates with it (sumo/scripts/release).
SERVER_BUNDLES = ()

__all__ = [
    "DEFAULT_PRODUCT_ID",
    "PRODUCTS",
    "SERVER_BUNDLES",
]
