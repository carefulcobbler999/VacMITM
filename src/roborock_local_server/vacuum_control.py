"""Start, send home, stop and find: what the dashboard's buttons ask of a vacuum. Also its MAC address, which routers ask for.

A command takes the same way as one from an app: over this server's own message hub to the vacuum. Nothing goes to Roborock.
Only V1 vacuums understand these commands. The Q7 and Q10 models speak another protocol, so they are turned away.
"""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any

from roborock.roborock_typing import RoborockCommand as Command

from .bundled_backend.shared.routine_runner import _RoutineMqttClient

# A child logger: only real_stack.<name> loggers have an output handler, plain real_stack drops INFO.
logger = logging.getLogger("real_stack.api")

ACTIONS = ("start", "home", "stop", "find")
# A clean that was interrupted goes on with the command it was started as. The number is the status field "in_cleaning";
# 4 is a quick mapping run. Anything else, a new clean too, is app_start.
_RESUME = {2: Command.RESUME_ZONED_CLEAN, 3: Command.RESUME_SEGMENT_CLEAN, 4: Command.APP_RESUME_BUILD_MAP}
_UPDATING, _ERROR = 14, 12  # the state codes of a vacuum that installs an update, and of one that stopped with an error
# How long after a command to ask what the vacuum does now, so the page can show it.
SETTLE_SECONDS = 1.5
# A vacuum that stopped with an error says yes to a command, tries, and may stop again. A Qrevo Edge 3 Pro in a no-go zone did after five seconds.
RETRY_SECONDS = 6


class VacuumControl:
    def __init__(self, supervisor: Any) -> None:
        self._supervisor = supervisor
        self._busy: set[str] = set()  # the vacuums a button is being pressed for right now
        self._macs: dict[str, str] = {}  # what each vacuum said its MAC address is. That never changes.

    async def do(self, duid: str, action: str) -> str:
        """Sends one command and waits for the vacuum's answer. Returns why it didn't work, or "" when the vacuum said yes."""
        if action not in ACTIONS:
            return "The server doesn't know that button."
        vacuum, reason = self._find(duid)
        if reason:
            return reason
        if (self._supervisor.ota_installer.install_state(duid) or {}).get("running"):
            return "The vacuum is installing an update. Wait until it's done."
        if duid in self._busy:
            return "The vacuum is still busy with the last button. Wait a moment."
        self._busy.add(duid)
        try:
            return await self._send({"duid": duid, "localkey": str(vacuum.get("local_key") or "")}, action)
        finally:
            self._busy.discard(duid)

    def _find(self, duid: str) -> tuple[dict[str, Any], str]:
        """The vacuum, and why it can't be asked anything right now, or ""."""
        vacuums = self._supervisor._vacuums_payload()["vacuums"]
        vacuum = next((item for item in vacuums if duid and str(item.get("duid") or "") == duid), None)
        if vacuum is None:
            return {}, "This vacuum isn't on the server anymore."
        if str(vacuum.get("pv") or "1.0").strip() != "1.0" or (vacuum.get("onboarding") or {}).get("unsupported"):
            return vacuum, "This model can't be controlled from here. Use your app."
        if not vacuum.get("connected"):
            return vacuum, "The vacuum isn't connected right now."
        return vacuum, ""

    async def mac(self, duid: str) -> str:
        """Asks the vacuum for its MAC address. Returns "" when it can't say."""
        if duid in self._macs:
            return self._macs[duid]
        vacuum, reason = self._find(duid)
        if reason:
            return ""
        client = None
        try:
            client = _RoutineMqttClient(self._supervisor.context, {"duid": duid, "localkey": str(vacuum.get("local_key") or "")}, logger)
            await client.connect()
            network = await client.send_command(Command.GET_NETWORK_INFO, [])
        except Exception as exc:  # noqa: BLE001
            logger.warning("The vacuum %s didn't give its MAC address: %s", duid, exc)
            return ""
        finally:
            if client is not None:
                try:
                    await client.close()
                except Exception as exc:  # noqa: BLE001
                    logger.warning("Closing the vacuum connection failed: %s", exc)
        network = network[0] if isinstance(network, list) and network else network
        mac = str(network.get("mac") or "").strip().upper() if isinstance(network, dict) else ""
        if not re.fullmatch(r"([0-9A-F]{2}:){5}[0-9A-F]{2}", mac):
            return ""
        self._macs[duid] = mac
        return mac

    async def _send(self, device: dict[str, str], action: str) -> str:
        client = None
        try:
            client = _RoutineMqttClient(self._supervisor.context, device, logger)
            await client.connect()
            try:
                status = await client.send_command(Command.GET_STATUS, [])
            except Exception as exc:  # noqa: BLE001
                logger.warning("The vacuum %s didn't answer before %s: %s", device["duid"], action, exc)
                return "The vacuum didn't answer. Check that it's switched on, then try again."
            status = status[0] if isinstance(status, list) and status else status
            status = status if isinstance(status, dict) else {}
            if status.get("state") == _UPDATING:
                return "The vacuum is installing an update. Wait until it's done."
            command = {"home": Command.APP_CHARGE, "stop": Command.APP_STOP, "find": Command.FIND_ME}.get(action) or _RESUME.get(status.get("in_cleaning"), Command.APP_START)
            try:
                await client.send_command(command, [])
            except Exception as exc:  # noqa: BLE001
                logger.warning("The vacuum %s refused %s: %s", device["duid"], command.value, exc)
                return "The vacuum said it can't do that right now. Have a look at it, or try again in a minute."
            logger.info("Sent %s to %s from the dashboard", command.value, device["duid"])
            # The answer to this passes the server's own record of the vacuum, so the page shows the new state at once.
            await asyncio.sleep(SETTLE_SECONDS)
            try:
                await client.send_command(Command.GET_STATUS, [])
                if status.get("state") == _ERROR and action in ("start", "home"):
                    await asyncio.sleep(RETRY_SECONDS)
                    after = await client.send_command(Command.GET_STATUS, [])
                    after = after[0] if isinstance(after, list) and after else after
                    if isinstance(after, dict) and after.get("state") == _ERROR:
                        return "The vacuum tried, but stopped again with a problem."
            except Exception:  # noqa: BLE001
                pass  # the command went through, and the vacuum tells its state by itself soon
            return ""
        except Exception as exc:  # noqa: BLE001
            logger.warning("Could not reach %s for %s: %s", device["duid"], action, exc)
            return "The server couldn't reach the vacuum. Try again in a minute."
        finally:
            if client is not None:
                try:
                    await client.close()
                except Exception as exc:  # noqa: BLE001
                    logger.warning("Closing the vacuum connection failed: %s", exc)
