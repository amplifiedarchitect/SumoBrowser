#!/usr/bin/env python3
"""Update feeds: the feed record (spec) and the browser appcast (render)."""

from .render import render_browser_appcast
from .spec import FeedSpec

__all__ = ["FeedSpec", "render_browser_appcast"]
