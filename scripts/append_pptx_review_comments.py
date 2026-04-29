#!/usr/bin/env python3
"""Inject review comments as native PowerPoint comments.

Usage:
  python3 append_pptx_review_comments.py <input.pptx> <output.pptx> <threads.json>
"""

from __future__ import annotations

import copy
import json
import os
import re
import sys
import tempfile
import uuid
import zipfile
from datetime import datetime
from xml.etree import ElementTree as ET
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_AUTO_SHAPE_TYPE

P_NS = "http://schemas.openxmlformats.org/presentationml/2006/main"
R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PR_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
CT_NS = "http://schemas.openxmlformats.org/package/2006/content-types"
A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main"

COMMENT_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments"
COMMENT_AUTHORS_REL_TYPE = (
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/commentAuthors"
)
COMMENT_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.comment+xml"
COMMENT_AUTHORS_CONTENT_TYPE = (
    "application/vnd.openxmlformats-officedocument.presentationml.commentAuthors+xml"
)

ET.register_namespace("p", P_NS)
ET.register_namespace("r", R_NS)
ET.register_namespace("a", A_NS)


def _apply_visual_highlights(src_path: str, out_path: str, threads: list[dict]) -> None:
    """Keep annotation highlights on source slides without adding appendix slides."""
    prs = Presentation(src_path)

    for thread in threads:
        try:
            page_number = int(thread.get("pageNumber", 0) or 0)
        except Exception:
            page_number = 0
        if page_number <= 0 or page_number > len(prs.slides):
            continue

        slide = prs.slides[page_number - 1]
        rects = thread.get("rects") or []
        for rect in rects:
            try:
                x_pct = float(rect.get("x", 0))
                y_pct = float(rect.get("y", 0))
                w_pct = float(rect.get("width", 0))
                h_pct = float(rect.get("height", 0))
            except Exception:
                continue
            if w_pct <= 0 or h_pct <= 0:
                continue

            left = int((x_pct / 100.0) * prs.slide_width)
            top = int((y_pct / 100.0) * prs.slide_height)
            width = int((w_pct / 100.0) * prs.slide_width)
            height = int((h_pct / 100.0) * prs.slide_height)
            if width <= 0 or height <= 0:
                continue

            hl = slide.shapes.add_shape(MSO_AUTO_SHAPE_TYPE.RECTANGLE, left, top, width, height)
            hl.fill.solid()
            hl.fill.fore_color.rgb = RGBColor(255, 235, 120)
            hl.fill.transparency = 0.45
            hl.line.fill.background()

            # Keep source content readable by placing highlight behind text.
            sp = hl._element
            sp.getparent().remove(sp)
            slide.shapes._spTree.insert(2, sp)

    prs.save(out_path)


def _load_zip_entries(src_path: str) -> dict[str, bytes]:
    entries: dict[str, bytes] = {}
    with zipfile.ZipFile(src_path, "r") as zin:
        for info in zin.infolist():
            entries[info.filename] = zin.read(info.filename)
    return entries


def _save_zip_entries(dst_path: str, entries: dict[str, bytes]) -> None:
    with zipfile.ZipFile(dst_path, "w", compression=zipfile.ZIP_DEFLATED) as zout:
        for name in sorted(entries.keys()):
            zout.writestr(name, entries[name])


def _parse_xml(entries: dict[str, bytes], path: str) -> ET.Element:
    raw = entries.get(path)
    if raw is None:
        raise RuntimeError(f"Missing PPTX part: {path}")
    return ET.fromstring(raw)


def _write_xml(entries: dict[str, bytes], path: str, root: ET.Element) -> None:
    entries[path] = ET.tostring(root, encoding="utf-8", xml_declaration=True)


def _coerce_iso(value: str | None) -> str:
    if not value:
        return datetime.utcnow().replace(microsecond=0).isoformat() + "Z"
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")
    except Exception:
        return datetime.utcnow().replace(microsecond=0).isoformat() + "Z"


def _get_root_tag_name(tag: str) -> str:
    if "}" in tag:
        return tag.split("}", 1)[1]
    return tag


def _get_or_create_slide_rels(entries: dict[str, bytes], slide_num: int) -> ET.Element:
    rels_path = f"ppt/slides/_rels/slide{slide_num}.xml.rels"
    if rels_path in entries:
        return _parse_xml(entries, rels_path)
    root = ET.Element(f"{{{PR_NS}}}Relationships")
    _write_xml(entries, rels_path, root)
    return root


def _next_rel_id(rels_root: ET.Element) -> str:
    max_id = 0
    for rel in rels_root.findall(f"{{{PR_NS}}}Relationship"):
        rid = rel.get("Id", "")
        m = re.match(r"rId(\d+)$", rid)
        if m:
            max_id = max(max_id, int(m.group(1)))
    return f"rId{max_id + 1}"


def _ensure_comment_authors(entries: dict[str, bytes]) -> ET.Element:
    authors_path = "ppt/commentAuthors.xml"
    if authors_path in entries:
        return _parse_xml(entries, authors_path)
    root = ET.Element(f"{{{P_NS}}}cmAuthorLst")
    _write_xml(entries, authors_path, root)
    return root


def _ensure_presentation_authors_relationship(entries: dict[str, bytes]) -> None:
    rels_path = "ppt/_rels/presentation.xml.rels"
    rels_root = _parse_xml(entries, rels_path)
    for rel in rels_root.findall(f"{{{PR_NS}}}Relationship"):
        if rel.get("Type") == COMMENT_AUTHORS_REL_TYPE and rel.get("Target") == "commentAuthors.xml":
            return
    rel = ET.SubElement(rels_root, f"{{{PR_NS}}}Relationship")
    rel.set("Id", _next_rel_id(rels_root))
    rel.set("Type", COMMENT_AUTHORS_REL_TYPE)
    rel.set("Target", "commentAuthors.xml")
    _write_xml(entries, rels_path, rels_root)


def _ensure_content_types(entries: dict[str, bytes], comment_paths: list[str]) -> None:
    root = _parse_xml(entries, "[Content_Types].xml")
    overrides = root.findall(f"{{{CT_NS}}}Override")
    has_authors = any(
        ov.get("PartName") == "/ppt/commentAuthors.xml" and ov.get("ContentType") == COMMENT_AUTHORS_CONTENT_TYPE
        for ov in overrides
    )
    if not has_authors:
        ov = ET.SubElement(root, f"{{{CT_NS}}}Override")
        ov.set("PartName", "/ppt/commentAuthors.xml")
        ov.set("ContentType", COMMENT_AUTHORS_CONTENT_TYPE)

    existing_parts = {ov.get("PartName") for ov in overrides}
    for path in comment_paths:
        part_name = "/" + path
        if part_name in existing_parts:
            continue
        ov = ET.SubElement(root, f"{{{CT_NS}}}Override")
        ov.set("PartName", part_name)
        ov.set("ContentType", COMMENT_CONTENT_TYPE)
        existing_parts.add(part_name)

    _write_xml(entries, "[Content_Types].xml", root)


def _scan_next_comment_part_number(entries: dict[str, bytes]) -> int:
    max_idx = 0
    for name in entries.keys():
        m = re.match(r"ppt/comments/comment(\d+)\.xml$", name)
        if m:
            max_idx = max(max_idx, int(m.group(1)))
    return max_idx + 1


def _build_author_maps(authors_root: ET.Element) -> tuple[dict[str, ET.Element], dict[int, int]]:
    by_name: dict[str, ET.Element] = {}
    idx_by_id: dict[int, int] = {}
    for author in authors_root.findall(f"{{{P_NS}}}cmAuthor"):
        name = author.get("name", "").strip()
        if name:
            by_name[name] = author
        try:
            author_id = int(author.get("id", "0"))
        except Exception:
            author_id = 0
        try:
            last_idx = int(author.get("lastIdx", "0"))
        except Exception:
            last_idx = 0
        idx_by_id[author_id] = max(idx_by_id.get(author_id, 0), last_idx)
    return by_name, idx_by_id


def _initials(name: str) -> str:
    parts = [p for p in re.split(r"\s+", name.strip()) if p]
    if not parts:
        return "U"
    return "".join(part[0].upper() for part in parts[:2])[:2]


def _ensure_author(
    authors_root: ET.Element,
    by_name: dict[str, ET.Element],
    idx_by_id: dict[int, int],
    name: str,
) -> tuple[int, int]:
    normalized = (name or "").strip() or "Unknown"
    existing = by_name.get(normalized)
    if existing is not None:
        author_id = int(existing.get("id", "0"))
        next_idx = idx_by_id.get(author_id, 0) + 1
        idx_by_id[author_id] = next_idx
        existing.set("lastIdx", str(next_idx))
        return author_id, next_idx

    next_author_id = 0
    for v in idx_by_id.keys():
        next_author_id = max(next_author_id, v)
    next_author_id += 1
    next_idx = 1
    idx_by_id[next_author_id] = next_idx

    el = ET.SubElement(authors_root, f"{{{P_NS}}}cmAuthor")
    el.set("id", str(next_author_id))
    el.set("name", normalized)
    el.set("initials", _initials(normalized))
    el.set("lastIdx", str(next_idx))
    el.set("clrIdx", str((next_author_id - 1) % 8))
    by_name[normalized] = el
    return next_author_id, next_idx


def _comment_text_for_item(thread: dict, comment: dict) -> str:
    selected_text = (thread.get("selectedText") or "").strip()
    body = (comment.get("text") or "").strip()
    if selected_text and body:
        return f"{selected_text}\n\n{body}"
    if body:
        return body
    if selected_text:
        return selected_text
    return "(empty)"


def _comment_text_with_reply_fallback(thread: dict, source_comments: list[dict]) -> str:
    root_text = _comment_text_for_item(thread, source_comments[0])
    if len(source_comments) <= 1:
        return root_text

    reply_lines = []
    for reply in source_comments[1:]:
        author = (reply.get("author") or "Unknown").strip() or "Unknown"
        body = (reply.get("text") or "").strip() or "(empty)"
        reply_lines.append(f"{author}: {body}")

    return f"{root_text}\n\nReplies:\n" + "\n".join(reply_lines)


def _append_reply(reply_list: ET.Element, text: str, author_id: int, created_at: str) -> None:
    cm_reply = ET.SubElement(reply_list, f"{{{P_NS}}}cmReply")
    cm_reply.set("id", "{" + str(uuid.uuid4()) + "}")
    cm_reply.set("authorId", str(author_id))
    cm_reply.set("created", created_at)

    tx_body = ET.SubElement(cm_reply, f"{{{P_NS}}}txBody")
    ET.SubElement(tx_body, f"{{{A_NS}}}bodyPr")
    ET.SubElement(tx_body, f"{{{A_NS}}}lstStyle")
    p = ET.SubElement(tx_body, f"{{{A_NS}}}p")
    r = ET.SubElement(p, f"{{{A_NS}}}r")
    t = ET.SubElement(r, f"{{{A_NS}}}t")
    t.text = text


def _position_from_thread(thread: dict, nth_on_slide: int) -> tuple[int, int]:
    rects = thread.get("rects") or []
    if rects:
        try:
            r = rects[0]
            x = float(r.get("x", 5.0))
            y = float(r.get("y", 5.0))
            x_emu = int((x / 100.0) * 9144000)
            y_emu = int((y / 100.0) * 6858000)
            return max(10000, x_emu), max(10000, y_emu)
        except Exception:
            pass
    base_x = 350000
    base_y = 300000 + nth_on_slide * 220000
    return base_x, base_y


def _create_comment_part(entries: dict[str, bytes], part_path: str) -> ET.Element:
    root = ET.Element(f"{{{P_NS}}}cmLst")
    _write_xml(entries, part_path, root)
    return root


def _append_comments(entries: dict[str, bytes], threads: list[dict]) -> list[str]:
    comment_paths_written: list[str] = []
    authors_root = _ensure_comment_authors(entries)
    _ensure_presentation_authors_relationship(entries)
    by_name, idx_by_id = _build_author_maps(authors_root)

    next_part_num = _scan_next_comment_part_number(entries)
    comments_part_by_slide: dict[int, tuple[str, ET.Element]] = {}
    comment_count_by_slide: dict[int, int] = {}

    for thread in threads:
        try:
            slide_num = int(thread.get("pageNumber", 0) or 0)
        except Exception:
            slide_num = 0
        if slide_num <= 0:
            continue
        if f"ppt/slides/slide{slide_num}.xml" not in entries:
            continue

        rels_root = _get_or_create_slide_rels(entries, slide_num)

        if slide_num not in comments_part_by_slide:
            existing_rel = None
            for rel in rels_root.findall(f"{{{PR_NS}}}Relationship"):
                if rel.get("Type") == COMMENT_REL_TYPE:
                    existing_rel = rel
                    break

            if existing_rel is not None:
                target = existing_rel.get("Target", "")
                part_path = f"ppt/slides/{target}".replace("ppt/slides/../", "ppt/")
                part_path = part_path.replace("ppt//", "ppt/")
                root = _parse_xml(entries, part_path) if part_path in entries else _create_comment_part(entries, part_path)
            else:
                part_path = f"ppt/comments/comment{next_part_num}.xml"
                next_part_num += 1
                root = _create_comment_part(entries, part_path)
                rel = ET.SubElement(rels_root, f"{{{PR_NS}}}Relationship")
                rel.set("Id", _next_rel_id(rels_root))
                rel.set("Type", COMMENT_REL_TYPE)
                rel.set("Target", f"../comments/{part_path.rsplit('/', 1)[-1]}")
                _write_xml(entries, f"ppt/slides/_rels/slide{slide_num}.xml.rels", rels_root)

            comments_part_by_slide[slide_num] = (part_path, root)
            comment_count_by_slide[slide_num] = len(root.findall(f"{{{P_NS}}}cm"))
            if part_path not in comment_paths_written:
                comment_paths_written.append(part_path)

        part_path, comments_root = comments_part_by_slide[slide_num]
        _ = part_path

        source_comments = thread.get("comments") or []
        if not source_comments:
            source_comments = [
                {
                    "author": thread.get("annotationAuthor", "Unknown"),
                    "text": "",
                    "createdAt": thread.get("createdAt"),
                }
            ]

        root_comment = source_comments[0]
        root_author_name = (
            root_comment.get("author") or thread.get("annotationAuthor") or "Unknown"
        ).strip() or "Unknown"
        root_author_id, root_author_idx = _ensure_author(
            authors_root, by_name, idx_by_id, root_author_name
        )
        comment_count_by_slide[slide_num] += 1
        x_emu, y_emu = _position_from_thread(thread, comment_count_by_slide[slide_num] - 1)

        cm = ET.SubElement(comments_root, f"{{{P_NS}}}cm")
        cm.set("authorId", str(root_author_id))
        cm.set("dt", _coerce_iso(root_comment.get("createdAt") or thread.get("createdAt")))
        cm.set("idx", str(root_author_idx))

        pos = ET.SubElement(cm, f"{{{P_NS}}}pos")
        pos.set("x", str(x_emu))
        pos.set("y", str(y_emu))

        text_el = ET.SubElement(cm, f"{{{P_NS}}}text")
        text_el.text = _comment_text_with_reply_fallback(thread, source_comments)

        if len(source_comments) > 1:
            reply_list = ET.SubElement(cm, f"{{{P_NS}}}replyLst")
            for reply in source_comments[1:]:
                reply_author_name = (
                    reply.get("author") or thread.get("annotationAuthor") or "Unknown"
                ).strip() or "Unknown"
                reply_author_id, _ = _ensure_author(
                    authors_root, by_name, idx_by_id, reply_author_name
                )
                reply_text = (reply.get("text") or "").strip() or "(empty)"
                reply_created = _coerce_iso(reply.get("createdAt") or thread.get("createdAt"))
                _append_reply(reply_list, reply_text, reply_author_id, reply_created)

        _write_xml(entries, comments_part_by_slide[slide_num][0], comments_root)

    _write_xml(entries, "ppt/commentAuthors.xml", authors_root)
    return comment_paths_written


def main() -> None:
    if len(sys.argv) < 4:
        print("usage: append_pptx_review_comments.py <in.pptx> <out.pptx> <threads.json>", file=sys.stderr)
        sys.exit(2)

    src, out, jpath = sys.argv[1], sys.argv[2], sys.argv[3]
    with open(jpath, encoding="utf-8") as f:
        payload = json.load(f)
    threads = payload.get("threads", [])

    source_for_comment_injection = src
    with tempfile.TemporaryDirectory(prefix="pptx-comments-") as tmpdir:
        highlighted_path = os.path.join(tmpdir, "highlighted.pptx")
        _apply_visual_highlights(src, highlighted_path, threads)
        source_for_comment_injection = highlighted_path

        entries = _load_zip_entries(source_for_comment_injection)
        original_entries = copy.deepcopy(entries)
        try:
            comment_paths = _append_comments(entries, threads)
            if comment_paths:
                _ensure_content_types(entries, comment_paths)
            _save_zip_entries(out, entries)
        except Exception:
            # Keep export resilient; if comment injection fails, return highlighted file.
            _save_zip_entries(out, original_entries)
            raise


if __name__ == "__main__":
    main()
