#!/usr/bin/env python3
"""Inject review threads as native DOCX comments (no appendix section)."""

from __future__ import annotations

import copy
import json
import re
import sys
import zipfile
from datetime import datetime
from xml.etree import ElementTree as ET

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PR_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
CT_NS = "http://schemas.openxmlformats.org/package/2006/content-types"

COMMENTS_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments"
COMMENTS_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"

ET.register_namespace("w", W_NS)
ET.register_namespace("r", R_NS)


def _load_entries(src_path: str) -> dict[str, bytes]:
    out: dict[str, bytes] = {}
    with zipfile.ZipFile(src_path, "r") as zin:
        for info in zin.infolist():
            out[info.filename] = zin.read(info.filename)
    return out


def _save_entries(dst_path: str, entries: dict[str, bytes]) -> None:
    with zipfile.ZipFile(dst_path, "w", compression=zipfile.ZIP_DEFLATED) as zout:
        for name in sorted(entries.keys()):
            zout.writestr(name, entries[name])


def _parse_xml(entries: dict[str, bytes], path: str) -> ET.Element:
    raw = entries.get(path)
    if raw is None:
        raise RuntimeError(f"Missing part: {path}")
    return ET.fromstring(raw)


def _write_xml(entries: dict[str, bytes], path: str, root: ET.Element) -> None:
    entries[path] = ET.tostring(root, encoding="utf-8", xml_declaration=True)


def _coerce_text(value: str | None) -> str:
    return (value or "").strip() or "(empty)"


def _coerce_iso(value: str | None) -> str:
    if not value:
        return datetime.utcnow().replace(microsecond=0).isoformat() + "Z"
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")
    except Exception:
        return datetime.utcnow().replace(microsecond=0).isoformat() + "Z"


def _make_comments_text(thread: dict) -> str:
    comments = thread.get("comments") or []
    selected = _coerce_text(thread.get("selectedText"))
    if not comments:
        return selected
    first = _coerce_text(comments[0].get("text"))
    base = f"{selected}\n\n{first}"
    if len(comments) == 1:
        return base
    reply_lines = []
    for c in comments[1:]:
        author = _coerce_text(c.get("author"))
        body = _coerce_text(c.get("text"))
        reply_lines.append(f"{author}: {body}")
    return base + "\n\nReplies:\n" + "\n".join(reply_lines)


def _ensure_comments_part(entries: dict[str, bytes]) -> ET.Element:
    path = "word/comments.xml"
    if path in entries:
        return _parse_xml(entries, path)
    root = ET.Element(f"{{{W_NS}}}comments")
    _write_xml(entries, path, root)
    return root


def _next_comment_id(comments_root: ET.Element) -> int:
    max_id = -1
    for c in comments_root.findall(f"{{{W_NS}}}comment"):
        try:
            max_id = max(max_id, int(c.get(f"{{{W_NS}}}id", "-1")))
        except Exception:
            pass
    return max_id + 1


def _ensure_comments_relationship(entries: dict[str, bytes]) -> None:
    rels_path = "word/_rels/document.xml.rels"
    rels = _parse_xml(entries, rels_path)
    for rel in rels.findall(f"{{{PR_NS}}}Relationship"):
        if rel.get("Type") == COMMENTS_REL_TYPE and rel.get("Target") == "comments.xml":
            return
    rid_nums = []
    for rel in rels.findall(f"{{{PR_NS}}}Relationship"):
        rid = rel.get("Id", "")
        m = re.match(r"rId(\d+)$", rid)
        if m:
            rid_nums.append(int(m.group(1)))
    new_rid = f"rId{(max(rid_nums) + 1) if rid_nums else 1}"
    rel = ET.SubElement(rels, f"{{{PR_NS}}}Relationship")
    rel.set("Id", new_rid)
    rel.set("Type", COMMENTS_REL_TYPE)
    rel.set("Target", "comments.xml")
    _write_xml(entries, rels_path, rels)


def _ensure_content_types(entries: dict[str, bytes]) -> None:
    root = _parse_xml(entries, "[Content_Types].xml")
    for ov in root.findall(f"{{{CT_NS}}}Override"):
        if ov.get("PartName") == "/word/comments.xml":
            return
    ov = ET.SubElement(root, f"{{{CT_NS}}}Override")
    ov.set("PartName", "/word/comments.xml")
    ov.set("ContentType", COMMENTS_CONTENT_TYPE)
    _write_xml(entries, "[Content_Types].xml", root)


def _set_run_highlight(run_el: ET.Element) -> None:
    rpr = run_el.find(f"{{{W_NS}}}rPr")
    if rpr is None:
        rpr = ET.Element(f"{{{W_NS}}}rPr")
        run_el.insert(0, rpr)
    hi = rpr.find(f"{{{W_NS}}}highlight")
    if hi is None:
        hi = ET.SubElement(rpr, f"{{{W_NS}}}highlight")
    hi.set(f"{{{W_NS}}}val", "yellow")


def _make_run(text: str) -> ET.Element:
    r = ET.Element(f"{{{W_NS}}}r")
    t = ET.SubElement(r, f"{{{W_NS}}}t")
    t.text = text
    if text.startswith(" ") or text.endswith(" "):
        t.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
    return r


def _make_comment_ref_run(comment_id: int) -> ET.Element:
    r = ET.Element(f"{{{W_NS}}}r")
    rpr = ET.SubElement(r, f"{{{W_NS}}}rPr")
    rstyle = ET.SubElement(rpr, f"{{{W_NS}}}rStyle")
    rstyle.set(f"{{{W_NS}}}val", "CommentReference")
    cref = ET.SubElement(r, f"{{{W_NS}}}commentReference")
    cref.set(f"{{{W_NS}}}id", str(comment_id))
    return r


def _append_comment_definition(comments_root: ET.Element, comment_id: int, author: str, dt: str, text: str) -> None:
    c = ET.SubElement(comments_root, f"{{{W_NS}}}comment")
    c.set(f"{{{W_NS}}}id", str(comment_id))
    c.set(f"{{{W_NS}}}author", author or "Unknown")
    c.set(f"{{{W_NS}}}date", dt)
    p = ET.SubElement(c, f"{{{W_NS}}}p")
    for idx, line in enumerate((text or "").splitlines() or ["(empty)"]):
        r = ET.SubElement(p, f"{{{W_NS}}}r")
        t = ET.SubElement(r, f"{{{W_NS}}}t")
        t.text = line
        if idx != len((text or "").splitlines()) - 1:
            ET.SubElement(r, f"{{{W_NS}}}br")


def _anchor_comment_in_document(document_root: ET.Element, selected_text: str, comment_id: int) -> bool:
    query = (selected_text or "").strip()
    body = document_root.find(f"{{{W_NS}}}body")
    if body is None:
        return False

    if query:
        for p in body.findall(f".//{{{W_NS}}}p"):
            for run in p.findall(f"{{{W_NS}}}r"):
                t = run.find(f"{{{W_NS}}}t")
                if t is None or not (t.text or ""):
                    continue
                full = t.text or ""
                idx = full.find(query)
                if idx == -1:
                    continue
                before = full[:idx]
                match = full[idx : idx + len(query)]
                after = full[idx + len(query) :]

                p_children = list(p)
                run_index = p_children.index(run)
                p.remove(run)

                insert_at = run_index
                if before:
                    p.insert(insert_at, _make_run(before))
                    insert_at += 1

                start = ET.Element(f"{{{W_NS}}}commentRangeStart")
                start.set(f"{{{W_NS}}}id", str(comment_id))
                p.insert(insert_at, start)
                insert_at += 1

                match_run = _make_run(match)
                _set_run_highlight(match_run)
                p.insert(insert_at, match_run)
                insert_at += 1

                end = ET.Element(f"{{{W_NS}}}commentRangeEnd")
                end.set(f"{{{W_NS}}}id", str(comment_id))
                p.insert(insert_at, end)
                insert_at += 1

                p.insert(insert_at, _make_comment_ref_run(comment_id))
                insert_at += 1

                if after:
                    p.insert(insert_at, _make_run(after))

                return True

    p = ET.SubElement(body, f"{{{W_NS}}}p")
    ET.SubElement(p, f"{{{W_NS}}}commentRangeStart").set(f"{{{W_NS}}}id", str(comment_id))
    fallback_run = _make_run(_coerce_text(selected_text))
    _set_run_highlight(fallback_run)
    p.append(fallback_run)
    ET.SubElement(p, f"{{{W_NS}}}commentRangeEnd").set(f"{{{W_NS}}}id", str(comment_id))
    p.append(_make_comment_ref_run(comment_id))
    return True


def main() -> None:
    if len(sys.argv) < 4:
        print("usage: append_docx_native_comments.py <in.docx> <out.docx> <threads.json>", file=sys.stderr)
        sys.exit(2)

    src, out, jpath = sys.argv[1], sys.argv[2], sys.argv[3]
    with open(jpath, encoding="utf-8") as f:
        payload = json.load(f)
    threads = payload.get("threads", [])

    entries = _load_entries(src)
    original_entries = copy.deepcopy(entries)
    try:
        comments_root = _ensure_comments_part(entries)
        document_root = _parse_xml(entries, "word/document.xml")
        _ensure_comments_relationship(entries)
        _ensure_content_types(entries)

        next_id = _next_comment_id(comments_root)
        for thread in threads:
            comments = thread.get("comments") or []
            author = (
                (comments[0].get("author") if comments else None)
                or thread.get("annotationAuthor")
                or "Unknown"
            )
            created_at = (
                (comments[0].get("createdAt") if comments else None)
                or thread.get("createdAt")
            )
            text = _make_comments_text(thread)
            comment_id = next_id
            next_id += 1

            _append_comment_definition(
                comments_root,
                comment_id,
                _coerce_text(author),
                _coerce_iso(created_at),
                text,
            )
            _anchor_comment_in_document(document_root, thread.get("selectedText", ""), comment_id)

        _write_xml(entries, "word/comments.xml", comments_root)
        _write_xml(entries, "word/document.xml", document_root)
        _save_entries(out, entries)
    except Exception:
        _save_entries(out, original_entries)
        raise


if __name__ == "__main__":
    main()
