"""Accuracy test for photo auto-fill against the hand labels in vision-test-photos/labels.md.

Every run calls the Claude API and costs money. Run from backend/:
    .venv/Scripts/python -m scripts.vision_eval
"""

import asyncio
import base64
import io
import json
import re
from datetime import datetime
from pathlib import Path

from PIL import Image, ImageOps

from app.core.config import settings
from app.services import vision

PHOTOS = Path(__file__).resolve().parents[2] / "vision-test-photos"
MAX_EDGE = 2048  # same as the app's downscale in frontend/src/lib/photoAutofill.ts
# USD per million input and output tokens.
PRICES = {"claude-sonnet-5-5": (2, 10), "claude-opus-5-5": (4, 20), "claude-haiku-5-5": (0.10, 0.50)}


def read_labels() -> list[dict]:
    items = []
    for block in re.split(r"^### ", (PHOTOS / "labels.md").read_text(encoding="utf-8-sig"), flags=re.M)[1:]:
        fields = dict(re.findall(r"^- (\w+):[ \t]*(.*?)[ \t]*$", block, flags=re.M))
        items.append(
            {"item": block.split()[0], "files": re.findall(r'src="([^"]+)"', block), "labels": fields}
        )
    return items


def image_source(path: Path) -> dict:
    image = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    image.thumbnail((MAX_EDGE, MAX_EDGE))
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", quality=85)
    return {"type": "base64", "media_type": "image/jpeg", "data": base64.b64encode(buffer.getvalue()).decode()}


async def run_item(item: dict, limit: asyncio.Semaphore) -> dict:
    labels = item["labels"]
    cleanup = item["item"].startswith("cleanup")
    try:
        images = [image_source(PHOTOS / file) for file in item["files"]]
    except OSError as e:  # includes HEIC, which the app converts on upload but this script does not read
        return {**item, "error": f"skipped, cannot open photo: {e}"}
    async with limit:
        try:
            reply = await vision.analyze(
                images,
                vision.CLEANUP_SYSTEM if cleanup else vision.TRASH_REPORT_SYSTEM,
                "Count the filled trash bags in these photos." if cleanup else "How big is the cleanup job in this photo?",
                vision.CleanupAnswer if cleanup else vision.TrashReportAnswer,
            )
        except vision.VisionUnavailable as e:
            return {**item, "error": str(e)}
    answer = reply.parsed.model_dump()
    if cleanup:
        expected = [int(labels.get("small") or 0), int(labels.get("large") or 0)]
        got = [answer["small_bags"], answer["large_bags"]]
    else:
        expected = labels["severity"].lower()
        got = answer["severity"] if answer["trash_visible"] else "no trash"
    return {
        **item,
        "expected": expected,
        "got": got,
        "match": expected == got,
        "answer": answer,
        "model": reply.model,
        "input_tokens": reply.input_tokens,
        "output_tokens": reply.output_tokens,
    }


async def main() -> None:
    limit = asyncio.Semaphore(4)
    results = await asyncio.gather(*(run_item(item, limit) for item in read_labels()))

    for r in results:
        if "error" in r:
            print(f"{r['item']:14} ERROR {r['error']}")
            continue
        unclear = " (unclear)" if r["answer"].get("unclear") else ""
        print(f"{r['item']:14} {'ok  ' if r['match'] else 'MISS'} expected {r['expected']} got {r['got']}{unclear}")
        print(f"{'':19}{r['answer']['note']}")

    answered = [r for r in results if "error" not in r]
    for kind in ("cleanup", "report"):
        group = [r for r in answered if r["item"].startswith(kind)]
        print(f"{kind}: {sum(r['match'] for r in group)}/{len(group)} exact")
    totals = [r for r in answered if r["item"].startswith("cleanup")]
    print(f"cleanup total bag count right: {sum(sum(r['expected']) == sum(r['got']) for r in totals)}/{len(totals)}")

    input_tokens = sum(r["input_tokens"] for r in answered)
    output_tokens = sum(r["output_tokens"] for r in answered)
    price = PRICES.get(settings.vision_model)
    cost = f", about ${(input_tokens * price[0] + output_tokens * price[1]) / 1_000_000:.3f}" if price else ""
    print(f"model {settings.vision_model}: {input_tokens} input, {output_tokens} output tokens{cost}")

    out = PHOTOS / "results"
    out.mkdir(exist_ok=True)
    path = out / f"{datetime.now():%Y-%m-%d_%H%M%S}-{settings.vision_model}.json"
    path.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(f"saved {path}")


if __name__ == "__main__":
    asyncio.run(main())
