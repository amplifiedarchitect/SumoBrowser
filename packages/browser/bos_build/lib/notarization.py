"""Apple's notary: uploads a file, waits for the verdict and attaches the ticket.

The login is a notarytool profile stored in the signing keychain (MACOS_KEYCHAIN_PATH).
"""

import re
from pathlib import Path
from typing import List, Optional

from .utils import log_info, log_success, run_command

KEYCHAIN_PROFILE = "notarytool-profile"
WAIT_TIMEOUT = "2h"  # Apple goes on with its check after this; only our wait ends


def notarize(
    upload: Path, target: Path, assess: List[str], keychain: Optional[Path] = None
) -> None:
    """Have Apple check `upload`, then staple the ticket to `target` and ask Gatekeeper (spctl with `assess`)."""
    login = ["--keychain-profile", KEYCHAIN_PROFILE]
    if keychain:
        login += ["--keychain", str(keychain)]
    log_info(f"\n📤 Notarizing {target.name} (this may take a while)...")
    result = run_command(
        ["xcrun", "notarytool", "submit", str(upload), *login]
        + ["--wait", "--timeout", WAIT_TIMEOUT],
        check=False,
    )
    if result.returncode != 0 or "status: Accepted" not in result.stdout:
        submission = re.search(r"\bid: (\S+)", result.stdout)
        if submission:
            run_command(
                ["xcrun", "notarytool", "log", submission.group(1), *login],
                check=False,
            )
        raise RuntimeError(f"Apple did not accept {target.name}")
    run_command(["xcrun", "stapler", "staple", str(target)])
    run_command(["xcrun", "stapler", "validate", str(target)])
    run_command(["spctl", "-a", "-vvv", *assess, str(target)])
    log_success(f"{target.name} is notarized")
