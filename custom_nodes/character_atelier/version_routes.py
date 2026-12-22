"""Bridge E06 and Exchange to the local version branch on completed ComfyUI jobs."""
import asyncio
import ipaddress
import json
import logging
import os
from pathlib import Path
from urllib.parse import urlsplit

from aiohttp import web
import folder_paths
from server import PromptServer
from comfy_execution.utils import get_executing_context

from .version_store import Versions, key_for

server = PromptServer.instance
code = Path(folder_paths.base_path)
home = Path(os.environ.get("ATELIER_VERSION_HOME", code.parent / "Character_Atelier"))
store = Versions(os.environ.get("ATELIER_VERSION_REPO", code), home / "ImageVersions",
                 home / "runtime/versions/state", folder_paths.get_input_directory(),
                 folder_paths.get_output_directory())
PREFIX = "/character_atelier/versions"
watching = {}
failures = {}


async def finish(prompt_id):
    # Exchange may be mapped over several methods. Wait for task_done so all
    # final images are captured together, and never collect failed jobs.
    try:
        while True:
            row = server.prompt_queue.get_history(prompt_id=prompt_id).get(prompt_id)
            if row is not None:
                await asyncio.to_thread(store.capture, prompt_id, row)
                failures.pop(prompt_id, None)
                return
            running, _ = server.prompt_queue.get_current_queue_volatile()
            if not any(task[1] == prompt_id for task in running):
                row = server.prompt_queue.get_history(prompt_id=prompt_id).get(prompt_id)
                if row is not None:
                    await asyncio.to_thread(store.capture, prompt_id, row)
                return
            await asyncio.sleep(.18)
    except Exception as exc:
        logging.exception("Atelier: could not stage a completed run")
        failures[prompt_id] = str(exc)[:240]
    finally:
        watching.pop(prompt_id, None)


def watch(prompt_id):
    if prompt_id not in watching:
        watching[prompt_id] = asyncio.create_task(finish(prompt_id))


def record_result(result):
    ctx = get_executing_context()
    if ctx and result["ui"].get("images"):
        result["ui"]["atelier_run"] = [key_for(ctx.prompt_id)]
        server.loop.call_soon_threadsafe(watch, ctx.prompt_id)
    return result


def local(request):
    try:
        allowed = ipaddress.ip_address(request.remote).is_loopback
    except (ValueError, TypeError):
        allowed = False
    origin = request.headers.get("Origin")
    if not allowed or (origin and urlsplit(origin).netloc != request.host):
        raise web.HTTPForbidden(text="图片版本库仅供本机访问。")


async def response(fn, *args):
    try:
        result = await asyncio.to_thread(fn, *args)
        if isinstance(result, Path):
            return web.FileResponse(result, headers={"Cache-Control":"private, no-store"})
        return web.json_response(result, headers={"Cache-Control":"no-store"})
    except (ValueError, KeyError, FileNotFoundError, OSError, RuntimeError) as error:
        raise web.HTTPBadRequest(text=str(error)[:300]) from error


@server.routes.get(PREFIX)
async def catalog(request):
    local(request)
    # A queue request can arrive during the small gap between the final
    # execution event and the worker moving the job to history.
    if watching:
        await asyncio.wait(list(watching.values()), timeout=.35)
    def listing():
        return {**store.catalog(), "warnings":list(failures.values())}
    return await response(listing)


@server.routes.get(PREFIX + "/{key}/{group:input|output}/{index:[0-9]+}")
async def asset(request):
    local(request)
    p = request.match_info
    return await response(store.asset, p["key"], int(p["index"]), p["group"] == "input")


@server.routes.post(PREFIX + "/{action}")
async def operate(request):
    local(request)
    if request.content_type != "application/json":
        raise web.HTTPUnsupportedMediaType()
    try:
        data = await request.json()
    except (json.JSONDecodeError, ValueError):
        raise web.HTTPBadRequest(text="无效的版本请求。")
    if not isinstance(data,dict):
        raise web.HTTPBadRequest()
    key, action = data.get("id"), request.match_info["action"]
    if action == "match":
        return await response(store.match, data.get("kind"), data.get("workflow"))
    if action == "commit":
        return await response(store.save, key, data.get("title",""), data.get("note",""))
    if action == "skip":
        return await response(store.discard, key)
    if action == "transfer":
        return await response(store.transfer, key, data.get("index"), data.get("carrySkin") is True,
                              data.get("targetStage"))
    if action == "restore":
        return await response(store.restore, key)
    if action == "retry":
        for pid in tuple(failures):
            watch(pid)
        return web.json_response(True)
    raise web.HTTPNotFound()
