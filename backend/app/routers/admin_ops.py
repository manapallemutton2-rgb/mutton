"""Admin CRUD operations (port of `legacy/src/lib/admin-operations.server.ts`
and `legacy/src/lib/upload-image.server.ts`).

Every validator below reproduces the exact error message the TypeScript
validator threw, so the UI keeps surfacing identical text.

Changes vs the Supabase version:
  * every route now requires a signed admin session token (`require_admin`) —
    these endpoints used to be completely unauthenticated
  * images are written to local disk (`MEDIA_DIR`) instead of a Supabase
    storage bucket, and served at `/media/...`
  * the `update_category` priority-clearing condition is fixed (the old
    `raw == "" and raw is None` could never be true)
"""

from __future__ import annotations

import base64
import io
import json
import logging
import re
import secrets
from datetime import datetime as _datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

import anyio
from fastapi import APIRouter, Depends

from .. import db
from ..auth import require_admin
from ..config import IMAGE_BUCKET, image_url_for, media_dir
from decimal import Decimal

from ..services.common import clean_phone, convert_quantity, fetch_units
from ..services.wallet import TXN_REFUND, apply_txn, lock_balance

log = logging.getLogger("admin")

router = APIRouter(
    prefix="/api/admin",
    tags=["admin-ops"],
    dependencies=[Depends(require_admin)],
)

ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]
MAX_BASE64_LENGTH = int(10 * 1024 * 1024 * (4 / 3))  # ~10MB decoded

# The extension is taken from the *validated* content type, never from the
# client's filename: otherwise a `.html` upload (declared as image/png) would be
# stored and served by nginx as `text/html` on the site's own origin — stored
# XSS in the admin panel's feet.
MIME_EXTENSION = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
}

_UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


# ------------------------------------------------------------------ helpers


def _clean(value: Any) -> str:
    return str(value if value is not None else "").strip()


def _js_string(value: Any) -> str:
    """`String(value)` semantics from the TypeScript validators."""
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    return str(value)


def _js_number(value: Any) -> float:
    """`Number(value)` semantics from the TypeScript validators."""
    if value is None:
        return 0.0
    if isinstance(value, bool):
        return 1.0 if value else 0.0
    if isinstance(value, (int, float)):
        return float(value)
    try:
        return float(str(value).strip())
    except (TypeError, ValueError):
        return float("nan")


def _is_finite(n: float) -> bool:
    return n == n and n not in (float("inf"), float("-inf"))


def _is_valid_priority(n: float) -> bool:
    return _is_finite(n) and float(n).is_integer() and n >= 1


def _slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9-]", "", re.sub(r"\s+", "-", name.lower()))


def _friendly(err: Exception) -> RuntimeError:
    """Translate a Postgres error into the message the UI used to show."""
    code = getattr(err, "sqlstate", None)
    if code == "23505":  # unique_violation
        return RuntimeError("That name is already in use")
    if code == "23503":  # foreign_key_violation
        return RuntimeError("This item is still in use and cannot be removed")
    if code == "23514":  # check_violation
        return RuntimeError("Value not allowed")
    if code == "22P02":  # invalid_text_representation (bad uuid/int cast)
        return RuntimeError("Invalid value")
    # Anything else is ours to debug, not the caller's to read: Postgres errors
    # carry column names, constraint names and table names.
    log.error("Unhandled database error: %s", err, exc_info=err)
    return RuntimeError("Something went wrong. Please try again.")


def _require_uuid(value: Any, label: str = "id") -> str:
    """Reject a malformed id before it reaches a ``$n::uuid`` cast (500)."""
    if not isinstance(value, str) or not _UUID_RE.match(value.strip()):
        raise RuntimeError(f"Invalid {label}")
    return value.strip()


def _image_url_or_none(value: Any) -> str | None:
    """Only same-origin paths or HTTPS URLs may be stored as an image source.

    ``javascript:``/``data:``/``http:`` values would otherwise end up in an
    ``<img src>`` rendered on the site's origin.
    """
    if value in (None, ""):
        return None
    if not isinstance(value, str) or len(value) > 500:
        raise RuntimeError("Invalid image URL")
    if not (value.startswith("/") or value.startswith("https://")):
        raise RuntimeError("Invalid image URL")
    return value


def _clean_images(value: Any) -> list[str] | None:
    """Validate an optional product gallery (max 3 URLs). None = absent."""
    if value is None:
        return None
    if not isinstance(value, list) or len(value) > 3:
        raise RuntimeError("Up to 3 product images allowed")
    cleaned: list[str] = []
    for item in value:
        url = _image_url_or_none(item)
        if url:
            cleaned.append(url)
    return cleaned


async def _run(coro) -> Any:
    """Await a statement and convert Postgres errors to friendly messages."""
    try:
        return await coro
    except RuntimeError:
        raise
    except Exception as err:  # noqa: BLE001
        raise _friendly(err) from err


# --------------------------------------------------------------- local files


def _sanitize_file_name(name: str) -> str:
    cleaned = re.sub(r"_{2,}", "_", re.sub(r"[^a-zA-Z0-9._-]", "_", name))
    return cleaned[:200]


def _bucket_dir() -> Path:
    path = media_dir() / IMAGE_BUCKET
    path.mkdir(parents=True, exist_ok=True)
    return path


def _file_name_from_url(image_url: str) -> str | None:
    """Extract the object name from a `/product-images/<name>` URL.

    Handles both the new local URLs and the old Supabase storage URLs so
    pre-migration rows can still be cleaned up. Rejects anything containing
    path separators so a crafted URL cannot escape the bucket directory.
    """
    marker = f"/{IMAGE_BUCKET}/"
    if marker not in image_url:
        return None
    file_name = image_url.split(marker, 1)[1].split("?")[0].split("#")[0]
    if not file_name or "/" in file_name or "\\" in file_name or ".." in file_name:
        return None
    return file_name


def _delete_file(file_name: str) -> None:
    target = _bucket_dir() / file_name
    try:
        target.resolve().relative_to(_bucket_dir().resolve())
    except ValueError:
        return  # path escape attempt
    try:
        target.unlink(missing_ok=True)
    except OSError:
        pass


async def _reclaim_image(image_url: str | None) -> None:
    """Delete a local image file that no row points at any more.

    Replacing a product or category image used to leave the previous file on
    disk indefinitely — the URL moved, but the bytes never went anywhere, so a
    shop that tidied its catalogue every week would silently accumulate a copy
    of every image it ever had.

    Guarded twice: only files inside our own bucket are candidates (external
    `https://` URLs from the migration are left alone), and only when nothing
    references them any more, because an admin may deliberately reuse one URL
    across several rows.
    """
    if not image_url:
        return
    file_name = _file_name_from_url(image_url)
    if not file_name:
        return
    try:
        remaining = await db.fetchval(
            """
            SELECT (SELECT COUNT(*) FROM products
                     WHERE image_url = $1
                        OR position($1 IN COALESCE(images, '')) > 0)
                 + (SELECT COUNT(*) FROM categories WHERE image_url = $1)
            """,
            image_url,
        )
    except Exception as err:  # noqa: BLE001
        # Never let housekeeping fail the admin's actual request.
        log.warning("Could not check references for %s: %s", image_url, err)
        return
    if not remaining:
        _delete_file(file_name)


# ---------------------------------------------------------------- products


@router.post("/products/update")
async def update_product(payload: dict) -> dict:
    product_id = _require_uuid(payload.get("id"), "product id")
    updates = dict(payload.get("updates") or {})

    # Sanitize + validate partial updates so bad input fails fast with a clear message.
    if "name" in updates:
        name = _clean(updates["name"])
        if not name:
            raise RuntimeError("Product name is required")
        updates["name"] = name[:200]
    if "price" in updates:
        price = _js_number(updates["price"])
        if not _is_finite(price) or price <= 0:
            raise RuntimeError("Price must be a number greater than 0")
        updates["price"] = price
    if "stock" in updates:
        if updates["stock"] in ("", None):
            updates["stock"] = None
        else:
            stock = _js_number(updates["stock"])
            if not _is_finite(stock) or stock < 0:
                raise RuntimeError("Stock must be 0 or more (empty = unlimited)")
            updates["stock"] = stock
    if "priority" in updates:
        if updates["priority"] in ("", None):
            updates["priority"] = None
        else:
            priority = _js_number(updates["priority"])
            if not _is_valid_priority(priority):
                raise RuntimeError("Priority must be a positive whole number (1 = first)")
            updates["priority"] = int(priority)
    if "category" in updates:
        category = _clean(updates["category"]).lower()
        if not category:
            raise RuntimeError("Category is required")
        updates["category"] = category[:80]
    if "subcategory" in updates:
        sub = updates["subcategory"]
        if not sub:
            updates["subcategory"] = None
        elif not isinstance(sub, str) or len(sub) > 80:
            raise RuntimeError("Invalid subcategory")
    if "description" in updates:
        if updates["description"]:
            text = str(updates["description"]).strip()
            updates["description"] = text[:2000] if text else None
        else:
            updates["description"] = None
    # `unit`, `active` and `image_url` used to reach the UPDATE unvalidated: a
    # non-boolean `active` raised from asyncpg (500) and `image_url` could point
    # the catalogue at an arbitrary external origin.
    if "unit" in updates:
        unit = _clean(updates["unit"])
        if unit not in ("kg", "dozen", "piece", "tray"):
            raise RuntimeError("Invalid unit. Allowed: kg, dozen, piece, tray")
        updates["unit"] = unit
    if "active" in updates:
        active = updates["active"]
        if not isinstance(active, bool):
            raise RuntimeError("Invalid active flag")
        updates["active"] = active
    if "image_url" in updates:
        updates["image_url"] = _image_url_or_none(updates["image_url"])
    if "images" in updates:
        picked = _clean_images(updates["images"])
        updates["images"] = json.dumps(picked or [])
        updates["image_url"] = picked[0] if picked else None

    allowed_columns = {
        "name", "unit", "price", "image_url", "images", "active", "stock",
        "category", "subcategory", "priority", "description",
    }
    updates = {k: v for k, v in updates.items() if k in allowed_columns}
    if not updates:
        return {"success": True}

    # Read the outgoing image before overwriting it, so its file can be
    # reclaimed afterwards (see `_reclaim_image`).
    previous_image: str | None = None
    if "image_url" in updates or "images" in updates:
        prev = await _run(
            db.fetchrow(
                "SELECT image_url, images FROM products WHERE id = $1", product_id
            )
        )
        if prev:
            previous_image = prev["image_url"]
            if "images" not in updates:
                # Primary-only change (inline row upload): rebuild the
                # gallery with the new primary first, rest after it.
                try:
                    old_gallery = json.loads(prev["images"] or "[]")
                except (ValueError, TypeError):
                    old_gallery = []
                if not isinstance(old_gallery, list):
                    old_gallery = []
                new_primary = updates.get("image_url")
                merged = ([new_primary] if new_primary else []) + [
                    u for u in old_gallery if u != new_primary
                ]
                updates["images"] = json.dumps(merged[:3])

    # Column names come from the allow-list above, never from the request, so
    # this interpolation cannot be influenced by a caller.
    assignments = ", ".join(f"{col} = ${i + 2}" for i, col in enumerate(updates))
    await _run(
        db.execute(
            f"UPDATE products SET {assignments} WHERE id = $1",
            product_id,
            *updates.values(),
        )
    )
    if previous_image and previous_image != updates.get("image_url"):
        await _reclaim_image(previous_image)
    return {"success": True}


@router.post("/products/delete")
async def delete_product(payload: dict) -> dict:
    product_id = _require_uuid(payload.get("id"), "product id")
    previous_image = await _run(
        db.fetchval("SELECT image_url FROM products WHERE id = $1", product_id)
    )
    await _run(db.execute("DELETE FROM products WHERE id = $1", product_id))
    await _reclaim_image(previous_image)
    return {"success": True}


@router.post("/products/insert")
async def insert_product(payload: dict) -> dict:
    name = _clean(payload.get("name"))
    if not name:
        raise RuntimeError("Product name is required")
    category = _clean(payload.get("category")).lower()
    if not category:
        raise RuntimeError("Category is required — please select a category")
    price = _js_number(payload.get("price"))
    if not _is_finite(price) or price <= 0:
        raise RuntimeError("Price must be a number greater than 0")

    allowed_units = ["kg", "dozen", "piece", "tray"]
    unit = str(payload.get("unit") or "kg")
    if unit not in allowed_units:
        raise RuntimeError(f"Invalid unit. Allowed: {', '.join(allowed_units)}")

    stock: float | None = None
    if payload.get("stock") not in (None, ""):
        stock = _js_number(payload.get("stock"))
        if not _is_finite(stock) or stock < 0:
            raise RuntimeError("Stock must be 0 or more (empty = unlimited)")

    priority: int | None = None
    if payload.get("priority") not in (None, ""):
        priority_n = _js_number(payload.get("priority"))
        if not _is_valid_priority(priority_n):
            raise RuntimeError("Priority must be a positive whole number (1 = first)")
        priority = int(priority_n)

    # Auto-resolve priority collisions instead of throwing: previously any reused
    # priority blocked the insert with "already used". Now bump to max+1 in category.
    if priority is not None:
        clash = await db.fetchval(
            "SELECT 1 FROM products WHERE category = $1 AND priority = $2 LIMIT 1",
            category,
            priority,
        )
        if clash:
            maximum = await db.fetchval(
                "SELECT COALESCE(MAX(priority), 0) FROM products WHERE category = $1",
                category,
            )
            priority = int(maximum or 0) + 1

    picked_images = _clean_images(payload.get("images"))
    primary_image = (
        picked_images[0]
        if picked_images
        else _image_url_or_none(payload.get("image_url"))
    )
    stored_images = (
        picked_images
        if picked_images is not None
        else ([primary_image] if primary_image else [])
    )

    await _run(
        db.execute(
            """
            INSERT INTO products
              (name, unit, price, image_url, images, stock, active, category,
               subcategory, priority, description)
            VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7, $8, $9, $10)
            """,
            name,
            unit,
            price,
            primary_image,
            json.dumps(stored_images),
            stock,
            category,
            _clean(payload.get("subcategory"))[:80] or None,
            priority,
            str(payload["description"]).strip()[:2000] if payload.get("description") else None,
        )
    )
    return {"success": True}


@router.post("/products/remove-image")
async def remove_product_image(payload: dict) -> dict:
    product_id = _require_uuid(payload.get("productId"), "product id")
    image_url = payload.get("imageUrl") if isinstance(payload.get("imageUrl"), str) else None

    # Drop the image from the gallery; the next photo becomes primary.
    # Reference nulled first, then `_reclaim_image` decides — it checks
    # whether any other row still points at the same file before unlinking.
    prev = await _run(
        db.fetchrow(
            "SELECT image_url, images FROM products WHERE id = $1", product_id
        )
    )
    if prev:
        try:
            gallery = json.loads(prev["images"] or "[]")
        except (ValueError, TypeError):
            gallery = []
        if not isinstance(gallery, list):
            gallery = []
        remaining = [u for u in gallery if u != image_url]
        await _run(
            db.execute(
                "UPDATE products SET image_url = $1, images = $2 WHERE id = $3",
                remaining[0] if remaining else None,
                json.dumps(remaining),
                product_id,
            )
        )
    else:
        await _run(db.execute("UPDATE products SET image_url = NULL WHERE id = $1", product_id))
    await _reclaim_image(image_url)
    return {"success": True}


# ----------------------------------------------------------------- images


@router.post("/images/delete")
async def delete_storage_image(payload: dict) -> dict:
    image_url = payload.get("imageUrl")
    if not isinstance(image_url, str) or not image_url:
        raise RuntimeError("Invalid image url")
    file_name = _file_name_from_url(image_url)
    if file_name:
        _delete_file(file_name)
    return {"success": True}


def _optimize_image(content: bytes, content_type: str) -> tuple[bytes, str]:
    """Cap image size for fast page loads. Undecodable or animated
    images pass through untouched (magic-byte check already ran).

    The 2400px cap (not 1200) is deliberate: nutrition/weight labels
    are dense small text — at 1200px they are illegible even zoomed.
    JPEG q80 keeps a 2400px phone photo near ~0.5-1MB, and cards
    lazy-load, so the shop stays fast.
    """
    try:
        img = Image.open(io.BytesIO(content))
        if getattr(img, "is_animated", False):
            return content, content_type
        img = ImageOps.exif_transpose(img)
    except Exception:
        return content, content_type
    img.thumbnail((2400, 2400), Image.LANCZOS)
    buf = io.BytesIO()
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        img.convert("RGBA").save(buf, format="PNG", optimize=True)
        return buf.getvalue(), "image/png"
    img.convert("RGB").save(buf, format="JPEG", quality=80, optimize=True, progressive=True)
    return buf.getvalue(), "image/jpeg"


@router.post("/images/upload")
async def upload_image(payload: dict) -> dict:
    file_name = payload.get("fileName")
    b64 = payload.get("base64")
    content_type = payload.get("contentType")
    if not isinstance(file_name, str) or not isinstance(b64, str) or not isinstance(content_type, str):
        raise RuntimeError("Invalid upload data")
    if content_type not in ALLOWED_MIME_TYPES:
        raise RuntimeError(
            f"Invalid file type: {content_type}. Allowed: {', '.join(ALLOWED_MIME_TYPES)}"
        )
    if len(b64) > MAX_BASE64_LENGTH:
        raise RuntimeError("File too large. Maximum size is 10MB.")

    try:
        # NOTE: `run_sync` does not forward kwargs to the callable, so
        # `run_sync(b64decode, b64, validate=False)` raised TypeError and
        # every upload failed with "Invalid upload data". Use a lambda.
        content = await anyio.to_thread.run_sync(
            lambda: base64.b64decode(b64, validate=False)
        )
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError("Invalid upload data") from exc

    # Cheap magic-byte check — the declared content type is client-controlled.
    if not _looks_like_image(content, content_type):
        raise RuntimeError("File contents do not match the declared image type")

    # Limit big phone photos so the shop loads fast: resize to a 2400px
    # longest side and re-encode (JPEG q80; PNG kept when it has alpha).
    # 2400 (not 1200) keeps dense nutrition-label text legible when
    # zoomed. EXIF is dropped by re-encoding (strips location data).
    # Pillow work is CPU-bound: keep it off the event loop so a large
    # upload cannot freeze checkouts for its duration.
    content, content_type = await anyio.to_thread.run_sync(
        _optimize_image, content, content_type
    )

    # Build the stored name ourselves. The caller's extension is discarded:
    # nginx serves /media/ with the type implied by the extension, so a client
    # naming a file `x.html` while declaring `image/png` would have stored HTML
    # executed on this site's own origin. A random suffix also stops one admin
    # upload silently replacing another's file (and stops an attacker who knows
    # a filename from overwriting it).
    stem = _sanitize_file_name(file_name).lstrip(".")
    stem = re.sub(r"[^a-zA-Z0-9_-]", "", stem)[:60] or "image"

    # Exclusive create with a wide random suffix: no silent overwrite of
    # another product's image on the (unlikely) name collision.
    target = None
    for _attempt in range(3):
        file_name = f"{stem}-{secrets.token_hex(12)}.{MIME_EXTENSION[content_type]}"
        target = _bucket_dir() / file_name
        try:
            with target.open("xb") as fh:
                fh.write(content)
            break
        except FileExistsError:
            continue
        except OSError as exc:
            raise RuntimeError("Could not save the image") from exc
    else:
        raise RuntimeError("Could not save the image")

    return {"publicUrl": image_url_for(file_name)}


def _looks_like_image(content: bytes, content_type: str) -> bool:
    if len(content) < 12:
        return False
    signatures: dict[str, list[bytes]] = {
        "image/jpeg": [b"\xff\xd8\xff"],
        "image/png": [b"\x89PNG\r\n\x1a\n"],
        "image/gif": [b"GIF87a", b"GIF89a"],
        "image/webp": [b"RIFF"],
        "image/avif": [],
    }
    expected = signatures.get(content_type)
    if expected is None:
        return False
    if content_type == "image/avif":
        return b"ftyp" in content[:32]
    if content_type == "image/webp":
        return content[8:12] == b"WEBP"
    return any(content.startswith(sig) for sig in expected)


# --------------------------------------------------------------- settings


@router.post("/settings/update")
async def update_settings(payload: dict) -> dict:
    key = payload.get("key")
    if not isinstance(key, str) or not key.strip():
        raise RuntimeError("Invalid settings key")
    key = key.strip()[:80]
    if not re.fullmatch(r"[A-Za-z0-9_.:-]+", key):
        raise RuntimeError("Invalid settings key")
    value = str(payload.get("value") or "")[:2000]
    # Delivery-slot times must be HH:MM; a malformed edit here would break
    # slot assignment for every new order.
    if key in (
        "delivery_cutoff",
        "delivery_morning_start",
        "delivery_morning_end",
        "delivery_evening_start",
        "delivery_evening_end",
    ) and not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", value.strip()):
        raise RuntimeError("Invalid time format. Use HH:MM (24-hour), e.g. 17:30")
    await _run(
        db.execute(
            """
            INSERT INTO settings (key, value, updated_at)
            VALUES ($1, $2, now())
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
            """,
            key,
            value,
        )
    )
    return {"success": True}


# ------------------------------------------------------------ communities


@router.post("/communities/insert")
async def insert_community(payload: dict) -> dict:
    name = str(payload.get("name") or "").strip()[:120]
    if not name:
        raise RuntimeError("Community name is required")
    await _run(db.execute("INSERT INTO communities (name) VALUES ($1)", name))
    return {"success": True}


@router.post("/communities/delete")
async def delete_community(payload: dict) -> dict:
    await _run(db.execute("DELETE FROM communities WHERE id = $1", _require_uuid(payload.get("id"), "community id")))
    return {"success": True}


@router.post("/communities/update")
async def update_community(payload: dict) -> dict:
    community_id = _require_uuid(payload.get("id"), "community id")
    name = _clean(payload.get("name"))
    if not name:
        raise RuntimeError("Community name is required")
    await _run(db.execute("UPDATE communities SET name = $2 WHERE id = $1", community_id, name[:120]))
    return {"success": True}


# ----------------------------------------------------------------- blocks


@router.post("/blocks/insert")
async def insert_block(payload: dict) -> dict:
    name = _clean(payload.get("name"))
    if not name:
        raise RuntimeError("Block name is required")
    await _run(
        db.execute(
            "INSERT INTO blocks (community_id, name) VALUES ($1, $2)",
            _require_uuid(payload.get("community_id"), "community id"),
            name[:120],
        )
    )
    return {"success": True}


@router.post("/blocks/update")
async def update_block(payload: dict) -> dict:
    block_id = _require_uuid(payload.get("id"), "block id")
    name = _clean(payload.get("name"))
    if not name:
        raise RuntimeError("Block name is required")
    await _run(db.execute("UPDATE blocks SET name = $2 WHERE id = $1", block_id, name[:120]))
    return {"success": True}


@router.post("/blocks/delete")
async def delete_block(payload: dict) -> dict:
    await _run(db.execute("DELETE FROM blocks WHERE id = $1", _require_uuid(payload.get("id"), "block id")))
    return {"success": True}


# ------------------------------------------------------------- categories


@router.post("/categories/insert")
async def insert_category(payload: dict) -> dict:
    name = _clean(payload.get("name"))
    if not name:
        raise RuntimeError("Category name is required")
    slug = _slugify(name)
    if not slug:
        raise RuntimeError("Category name is required")

    # JS: `d.priority === undefined || d.priority === "" ? null : Number(d.priority)`
    if "priority" not in payload or payload["priority"] == "":
        priority: int | None = None
    else:
        priority_n = _js_number(payload["priority"])
        if not _is_valid_priority(priority_n):
            raise RuntimeError("Priority must be a positive whole number")
        priority = int(priority_n)

    await _run(
        db.execute(
            "INSERT INTO categories (name, slug, priority, image_url) VALUES ($1, $2, $3, $4)",
            name,
            slug,
            priority,
            _image_url_or_none(payload.get("image_url")),
        )
    )
    return {"success": True}


@router.post("/categories/update")
async def update_category(payload: dict) -> dict:
    category_id = _require_uuid(payload.get("id"), "category id")

    updates: dict[str, Any] = {}
    if "name" in payload:
        name = _js_string(payload["name"]).strip()
        if not name:
            raise RuntimeError("Category name is required")
        updates["name"] = name
    if "priority" in payload:
        raw = payload["priority"]
        # JS: `d.priority === undefined ? undefined : d.priority === "" ? null : Number(d.priority)`
        # (the old port tested `raw == "" and raw is None`, which is never true)
        if raw == "" or raw is None:
            priority = None
        else:
            priority_n = _js_number(raw)
            if not _is_valid_priority(priority_n):
                raise RuntimeError("Priority must be a positive whole number")
            priority = int(priority_n)
        updates["priority"] = priority
    if "image_url" in payload:
        updates["image_url"] = _image_url_or_none(payload["image_url"])

    if not updates:
        return {"success": True}

    previous_image: str | None = None
    if "image_url" in updates:
        previous_image = await _run(
            db.fetchval("SELECT image_url FROM categories WHERE id = $1", category_id)
        )

    assignments = ", ".join(f"{col} = ${i + 2}" for i, col in enumerate(updates))
    await _run(
        db.execute(f"UPDATE categories SET {assignments} WHERE id = $1", category_id, *updates.values())
    )
    if previous_image and previous_image != updates.get("image_url"):
        await _reclaim_image(previous_image)
    return {"success": True}


@router.post("/categories/delete")
async def delete_category(payload: dict) -> dict:
    category_id = _require_uuid(payload.get("id"), "category id")
    previous_image = await _run(
        db.fetchval("SELECT image_url FROM categories WHERE id = $1", category_id)
    )
    await _run(db.execute("DELETE FROM categories WHERE id = $1", category_id))
    await _reclaim_image(previous_image)
    return {"success": True}


# ----------------------------------------------------------- subcategories


@router.post("/subcategories/insert")
async def insert_subcategory(payload: dict) -> dict:
    name = _clean(payload.get("name"))
    category_slug = _clean(payload.get("category_slug"))
    slug = _slugify(name)

    if not name or not category_slug:
        raise RuntimeError("Category and subcategory name are required")

    # JS: `d.priority === undefined || d.priority === "" ? null : Number(d.priority)`
    if "priority" not in payload or payload["priority"] == "":
        priority: int | None = None
    else:
        priority_n = _js_number(payload["priority"])
        if not _is_valid_priority(priority_n):
            raise RuntimeError("Priority must be a positive whole number")
        priority = int(priority_n)

    # Allow duplicate priorities (sorted stably).
    await _run(
        db.execute(
            "INSERT INTO subcategories (name, category_slug, slug, priority) "
            "VALUES ($1, $2, $3, $4)",
            name,
            category_slug,
            slug,
            priority,
        )
    )
    return {"success": True}


@router.post("/subcategories/update")
async def update_subcategory(payload: dict) -> dict:
    subcategory_id = _require_uuid(payload.get("id"), "subcategory id")

    updates: dict[str, Any] = {}
    if "name" in payload:
        name = _js_string(payload["name"]).strip()
        if not name:
            raise RuntimeError("Subcategory name is required")
        updates["name"] = name
    if "category_slug" in payload:
        category_slug = _js_string(payload["category_slug"]).strip()
        if not category_slug:
            raise RuntimeError("Parent category is required")
        updates["category_slug"] = category_slug
    if "priority" in payload:
        raw = payload["priority"]
        # JS: `d.priority === "" || d.priority === null ? null : Number(d.priority)`
        if raw == "" or raw is None:
            priority = None
        else:
            priority_n = _js_number(raw)
            if not _is_valid_priority(priority_n):
                raise RuntimeError("Priority must be a positive whole number")
            priority = int(priority_n)
        updates["priority"] = priority

    if not updates:
        return {"success": True}
    assignments = ", ".join(f"{col} = ${i + 2}" for i, col in enumerate(updates))
    await _run(
        db.execute(
            f"UPDATE subcategories SET {assignments} WHERE id = $1",
            subcategory_id,
            *updates.values(),
        )
    )
    return {"success": True}


@router.post("/subcategories/delete")
async def delete_subcategory(payload: dict) -> dict:
    await _run(db.execute("DELETE FROM subcategories WHERE id = $1", _require_uuid(payload.get("id"), "subcategory id")))
    return {"success": True}


# ----------------------------------------------------------------- orders


@router.post("/orders/delete")
async def delete_order(payload: dict) -> dict:
    order_id = _require_uuid(payload.get("id"), "order id")
    # Return stock for a live order before deleting; a cancelled order
    # already had its stock restored at cancellation time.
    row = await db.fetchrow(
        "SELECT fulfillment_status, phone, order_number, wallet_paid "
        "FROM orders WHERE id = $1",
        order_id,
    )
    if row and (row["fulfillment_status"] or "placed") != "cancelled":
        items = await db.fetch(
            """
            SELECT product_id, unit, quantity FROM order_items
             WHERE order_id = $1 AND product_id IS NOT NULL
            """,
            order_id,
        )
        units = await fetch_units([str(i["product_id"]) for i in items])
        for item in items:
            pid = str(item["product_id"])
            converted = convert_quantity(
                units.get(pid) or "kg",
                str(item["unit"] or ""),
                float(item["quantity"] or 0),
            )
            await db.execute(
                "SELECT restore_product_stock($1::uuid, $2::numeric)", pid, converted
            )
        # Live wallet order being deleted: money goes back to the wallet
        # (a cancelled order was already refunded at cancellation time).
        wallet_paid = Decimal(str(row["wallet_paid"] or 0))
        wallet_phone = clean_phone(row["phone"])
        if wallet_paid > 0 and wallet_phone:
            async with db.transaction() as conn:
                await apply_txn(
                    conn,
                    wallet_phone,
                    wallet_paid,
                    TXN_REFUND,
                    order_number=row["order_number"],
                    note="Order deleted",
                )
    await _run(db.execute("DELETE FROM orders WHERE id = $1", order_id))
    return {"success": True}


@router.post("/orders/delete-all")
async def delete_all_orders(payload: dict | None = None) -> dict:
    # Irreversible and total. The panel already shows a confirm dialog, but the
    # API must not rely on the caller's UI: a leaked admin token replayed with
    # curl would otherwise wipe every order in one request. Requiring an exact
    # phrase costs nothing legitimate and defeats drive-by replay.
    confirm = (payload or {}).get("confirm")
    if not isinstance(confirm, str) or confirm.strip().upper() != "DELETE ALL ORDERS":
        raise RuntimeError('Type "DELETE ALL ORDERS" to confirm')

    # Wallet-paid orders: refund every customer first (each in its own
    # transaction), so wiping the order book never silently destroys
    # wallet money. If a refund fails we abort before deleting anything.
    wallet_orders = await db.fetch(
        "SELECT phone, order_number, wallet_paid FROM orders "
        "WHERE wallet_paid > 0 AND COALESCE(fulfillment_status, 'placed') <> 'cancelled'"
    )
    for wrow in wallet_orders:
        wphone = clean_phone(wrow["phone"])
        if not wphone:
            continue
        async with db.transaction() as conn:
            await apply_txn(
                conn,
                wphone,
                Decimal(str(wrow["wallet_paid"] or 0)),
                TXN_REFUND,
                order_number=wrow["order_number"],
                note="Order deleted (delete all)",
            )

    # order_items -> orders has ON DELETE CASCADE, but delete the items first
    # anyway so this still works if the constraint was ever missing.
    await _run(db.execute("DELETE FROM order_items"))
    await _run(db.execute("DELETE FROM orders"))
    return {"success": True}


# ------------------------------------------------------------ admin reads
#
# Orders and order_items carry customer PII, so they are served here (behind
# the admin token) instead of from a public endpoint. Everything else the admin
# panel needs is already public read-only data.
#
# Both are bounded. `order_items` in particular grows without limit — the admin
# panel polls it every 10 seconds, so an unbounded dump would ship every line
# item ever sold on each tick and exhaust memory long before 60k users.

DEFAULT_ORDER_LIMIT = 2000
MAX_ORDER_LIMIT = 5000
MAX_ITEM_ORDER_IDS = 5000


def _bounded_limit(raw: Any) -> int:
    try:
        value = int(raw) if raw is not None else DEFAULT_ORDER_LIMIT
    except (TypeError, ValueError):
        value = DEFAULT_ORDER_LIMIT
    return max(1, min(value, MAX_ORDER_LIMIT))


@router.get("/orders")
async def admin_list_orders(limit: int = DEFAULT_ORDER_LIMIT) -> list[dict]:
    """Most recent orders first. `limit` is capped so one request cannot ask
    for the whole table."""
    return await db.fetch(
        """
        SELECT id, order_number, phone, customer_name, flat_no, alt_phone, email,
               packing_note, community_id, block_id, community_name, block_name,
               total, status, payment_status, payment_method, fulfillment_status,
               razorpay_order_id, razorpay_payment_id, delivery_slot,
               created_at
          FROM orders
         ORDER BY created_at DESC, id DESC
         LIMIT $1
        """,
        _bounded_limit(limit),
    )


@router.get("/order-items")
async def admin_list_order_items(order_ids: str = "") -> list[dict]:
    """Line items for the orders the panel is actually showing.

    ``order_ids`` is a comma-separated list. Without it this returns nothing
    rather than every row ever written — the previous behaviour shipped the
    entire table on a 10-second poll.
    """
    ids: list[str] = []
    for raw in order_ids.split(","):
        candidate = raw.strip()
        if candidate and _UUID_RE.match(candidate):
            ids.append(candidate)
        if len(ids) >= MAX_ITEM_ORDER_IDS:
            break
    if not ids:
        return []
    return await db.fetch(
        """
        SELECT id, order_id, product_id, product_name, unit, price, quantity, created_at
          FROM order_items
         WHERE order_id = ANY($1::uuid[])
         ORDER BY created_at ASC
        """,
        ids,
    )


@router.get("/daily-stats")
async def admin_daily_stats(date: str = "") -> dict:
    """One day's visits / orders for the Stats/Customer date pickers.

    Visits are NEW unique visitors whose first visit fell on that day —
    site_visitors keeps no per-day page-load history, and the anonymous
    browser id cannot be linked to a phone, so "visits without orders"
    is new visitors minus distinct customers ordering that day (the
    same arithmetic as the all-time definition, floored at 0). Day
    boundaries are Asia/Kolkata, applied as a half-open timestamptz
    range so the created_at/first_seen indexes stay usable (the old
    ``(ts AT TIME ZONE ...)::date = $1`` cast could not use them).
    """
    if not _DATE_RE.match(date or ""):
        raise RuntimeError("Invalid date")
    try:
        # asyncpg infers a date parameter from casts and its encoder
        # requires datetime objects — the range params below are aware
        # datetimes for the same reason.
        parsed_date = _datetime.strptime(date, "%Y-%m-%d").date()
    except ValueError:
        raise RuntimeError("Invalid date") from None

    ist = timezone(timedelta(hours=5, minutes=30))
    day_start = _datetime(parsed_date.year, parsed_date.month, parsed_date.day, tzinfo=ist)
    day_end = day_start + timedelta(days=1)

    new_visitors = await db.fetchval(
        """
        SELECT COUNT(*) FROM site_visitors
         WHERE first_seen >= $1 AND first_seen < $2
        """,
        day_start,
        day_end,
    )
    row = await db.fetchrow(
        """
        SELECT COUNT(*) AS orders, COUNT(DISTINCT phone) AS customers
          FROM orders
         WHERE created_at >= $1 AND created_at < $2
        """,
        day_start,
        day_end,
    )
    new_logins = await db.fetchval(
        """
        SELECT COUNT(*) FROM customer_logins
         WHERE first_seen >= $1 AND first_seen < $2
        """,
        day_start,
        day_end,
    )
    visitors = int(new_visitors or 0)
    customers = int(row["customers"]) if row else 0
    return {
        "date": date,
        "new_visitors": visitors,
        "new_logins": int(new_logins or 0),
        "orders": int(row["orders"]) if row else 0,
        "customers": customers,
        "visits_without_orders": max(0, visitors - customers),
    }


@router.get("/customers")
async def admin_customers(limit: int = 500) -> dict:
    """Everyone who has logged in, with how many orders they placed.

    Serves the admin Customers tab, which now shows buyers and
    non-buyers together (each row carries order_count; 0 = never
    ordered). Phones are compared on their last 10 digits so
    formatting variants (+91, spaces, dashes) cannot split one
    person into buyer + non-buyer. The row list is bounded like
    every other admin read.
    """
    total = await db.fetchval("SELECT COUNT(*) FROM customer_logins")
    with_orders = await db.fetchval(
        """
        SELECT COUNT(*) FROM customer_logins c
         WHERE EXISTS (
           SELECT 1 FROM orders o
            WHERE RIGHT(REGEXP_REPLACE(o.phone, '[^0-9]', '', 'g'), 10)
                = RIGHT(REGEXP_REPLACE(c.phone, '[^0-9]', '', 'g'), 10)
         )
        """
    )
    rows = await db.fetch(
        """
        SELECT c.phone, c.name, c.community_name, c.first_seen, c.last_seen,
               (SELECT COUNT(*) FROM orders o
                 WHERE RIGHT(REGEXP_REPLACE(o.phone, '[^0-9]', '', 'g'), 10)
                     = RIGHT(REGEXP_REPLACE(c.phone, '[^0-9]', '', 'g'), 10)
               ) AS order_count
          FROM customer_logins c
         ORDER BY c.last_seen DESC
         LIMIT $1
        """,
        _bounded_limit(limit),
    )
    total_orders = await db.fetchval("SELECT COUNT(*) FROM orders")
    total_int = int(total or 0)
    ordered_int = int(with_orders or 0)
    return {
        "total_logins": total_int,
        "with_orders": ordered_int,
        "without_orders": total_int - ordered_int,
        "total_orders": int(total_orders or 0),
        "rows": rows,
    }


FULFILLMENT_STATUSES = {"placed", "packed", "out_for_delivery", "delivered", "cancelled"}


@router.post("/orders/status")
async def admin_update_order_status(payload: dict) -> dict:
    """Move an order along its delivery lifecycle.

    Cancelling returns every line to stock (COD no-shows previously
    leaked it permanently, since stock deducts at placement); moving
    back out of cancelled re-deducts and fails cleanly when stock is
    no longer there. Re-applying the current status is a no-op.
    """
    order_id = payload.get("id")
    new_status = payload.get("status")
    if not isinstance(order_id, str) or not _UUID_RE.match(order_id):
        raise RuntimeError("Invalid order id")
    if new_status not in FULFILLMENT_STATUSES:
        raise RuntimeError("Invalid status")

    # One transaction with a row lock: concurrent/retried calls
    # serialise here, so stock restore/deduct can never run twice.
    async with db.transaction() as conn:
        row = await conn.fetchrow(
            "SELECT fulfillment_status, phone, order_number, wallet_paid "
            "FROM orders WHERE id = $1 FOR UPDATE",
            order_id,
        )
        if row is None:
            raise RuntimeError("Order not found")
        old_status = row["fulfillment_status"] or "placed"
        if old_status == new_status:
            return {"success": True, "status": new_status}

        if (new_status == "cancelled") != (old_status == "cancelled"):
            restoring = new_status == "cancelled"
            items = await conn.fetch(
                """
                SELECT product_id, unit, quantity FROM order_items
                 WHERE order_id = $1 AND product_id IS NOT NULL
                """,
                order_id,
            )
            units = {
                str(r["id"]): r["unit"]
                for r in await conn.fetch(
                    "SELECT id, unit FROM products WHERE id = ANY($1::uuid[])",
                    [str(i["product_id"]) for i in items],
                )
            }
            for item in items:
                product_id = str(item["product_id"])
                converted = convert_quantity(
                    units.get(product_id) or "kg",
                    str(item["unit"] or ""),
                    float(item["quantity"] or 0),
                )
                if restoring:
                    await conn.fetchrow(
                        "SELECT restore_product_stock($1::uuid, $2::numeric)",
                        product_id,
                        converted,
                    )
                else:
                    result = await conn.fetchrow(
                        "SELECT * FROM deduct_product_stock($1::uuid, $2::numeric)",
                        product_id,
                        converted,
                    )
                    if not result or not result.get("success"):
                        raise RuntimeError(
                            "Not enough stock to restore this order. "
                            "Add stock first, or keep it cancelled."
                        )

        # Wallet money follows the order: cancel refunds the wallet,
        # un-cancelling re-debits it (balance must cover it).
        wallet_paid = Decimal(str(row["wallet_paid"] or 0))
        wallet_phone = clean_phone(row["phone"]) or ""
        if wallet_paid > 0 and wallet_phone and (new_status == "cancelled") != (old_status == "cancelled"):
            if new_status == "cancelled":
                await apply_txn(
                    conn,
                    wallet_phone,
                    wallet_paid,
                    TXN_REFUND,
                    order_number=row["order_number"],
                    note="Order cancelled",
                )
            else:
                balance = await lock_balance(conn, wallet_phone)
                if balance < wallet_paid:
                    raise RuntimeError(
                        "Customer wallet balance is too low to restore this order. "
                        "Ask them to top up, or keep it cancelled."
                    )
                await apply_txn(
                    conn,
                    wallet_phone,
                    -wallet_paid,
                    "order_payment",
                    order_number=row["order_number"],
                    note="Order restored",
                )

        await conn.execute(
            "UPDATE orders SET fulfillment_status = $1 WHERE id = $2",
            new_status,
            order_id,
        )
    return {"success": True, "status": new_status}


@router.get("/products")
async def admin_list_products() -> list[dict]:
    """All products including unpublished ones (the public endpoint hides those).

    Bounded for the same reason as the reads above: the catalogue is edited by
    a handful of people, not paged through by thousands.
    """
    return await db.fetch(
        """
        SELECT id, name, unit, price, image_url, images, active, stock, category,
               subcategory, priority, description, created_at
          FROM products
         ORDER BY name ASC
         LIMIT 2000
        """
    )
