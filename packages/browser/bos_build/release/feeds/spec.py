#!/usr/bin/env python3
"""One update feed: its file name and what its appcast says."""

from dataclasses import dataclass
from typing import Tuple


@dataclass(frozen=True)
class FeedSpec:
    """One publishable feed: its key (file name) plus render metadata."""

    key: str
    kind: str  # "browser"
    product: str
    channel: str  # "prod"
    title: str = ""  # channel <title>
    link: str = ""  # channel <link>
    platform: str = ""  # "macos" | "win"
    artifact_keys: Tuple[str, ...] = ()
    legacy_titles: Tuple[str, ...] = ()
    bundle_id: str = ""
    publishable: bool = True
