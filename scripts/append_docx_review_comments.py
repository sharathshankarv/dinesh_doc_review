#!/usr/bin/env python3
"""Append a review-comments section to an existing DOCX (stdin paths via argv).

Uses run-level bold + font size instead of Word built-in Heading styles, because many
DOCX files do not define "Heading 1" / "Heading 2" and python-docx would raise.

Usage: python3 append_docx_review_comments.py <input.docx> <output.docx> <threads.json>
"""

from __future__ import annotations

import json
import sys
from datetime import datetime

from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import RGBColor
from docx.shared import Pt


def _bold_heading(doc: Document, text: str, size_pt: int):
    p = doc.add_paragraph()
    run = p.add_run(text)
    run.bold = True
    run.font.size = Pt(size_pt)
    return p


def _add_spacer(doc: Document, lines: int = 1) -> None:
    for _ in range(lines):
        doc.add_paragraph("")


def _append_label_value(paragraph, label: str, value: str) -> None:
    label_run = paragraph.add_run(label)
    label_run.bold = True
    paragraph.add_run(value or "-")


def _style_base_document(doc: Document) -> None:
    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11)


def _fmt_dt(value: str | None) -> str:
    if not value:
        return "-"
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt.strftime("%d %b %Y, %I:%M %p")
    except Exception:
        return str(value)


def _shade_cell(cell, color_hex: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), color_hex)
    tc_pr.append(shd)


def _comment_box(doc: Document, *, author: str, created_at: str, page_number: int, body: str) -> None:
    table = doc.add_table(rows=2, cols=2)
    try:
        table.style = "Table Grid"
    except Exception:
        # Some DOCX files don't define built-in table styles.
        pass

    top_left = table.cell(0, 0)
    top_right = table.cell(0, 1)
    bottom = table.cell(1, 0).merge(table.cell(1, 1))

    _shade_cell(top_left, "F3F6FB")
    _shade_cell(top_right, "F3F6FB")
    _shade_cell(bottom, "FFFFFF")

    conv = top_left.paragraphs[0]
    conv.paragraph_format.space_after = Pt(0)
    conv_run = conv.add_run("Conversation: ")
    conv_run.bold = True
    conv_run.font.size = Pt(10)
    conv_run.font.color.rgb = RGBColor(61, 81, 181)
    conv.add_run(f"{author} | {_fmt_dt(created_at)}")
    conv.runs[-1].font.size = Pt(10)

    page = top_right.paragraphs[0]
    page.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    page.paragraph_format.space_after = Pt(0)
    page_run = page.add_run("Page ")
    page_run.bold = True
    page_run.font.size = Pt(10)
    page_run.font.color.rgb = RGBColor(61, 81, 181)
    page.add_run(str(page_number if page_number else "-"))
    page.runs[-1].font.size = Pt(10)

    comment_p = bottom.paragraphs[0]
    comment_p.paragraph_format.space_before = Pt(3)
    comment_p.paragraph_format.space_after = Pt(3)
    label = comment_p.add_run("Comment: ")
    label.bold = True
    label.font.size = Pt(11)
    comment_p.add_run(body or "(empty)")
    comment_p.runs[-1].font.size = Pt(11)

    _add_spacer(doc)


def _make_run(
    text: str,
    *,
    highlight: bool = False,
    hyperlink_style: bool = False,
    bold: bool = False,
    size_pt: int | None = None,
    color_hex: str | None = None,
    underline: bool | None = None,
) -> OxmlElement:
    r = OxmlElement("w:r")
    rpr = OxmlElement("w:rPr")

    if hyperlink_style:
        rstyle = OxmlElement("w:rStyle")
        rstyle.set(qn("w:val"), "Hyperlink")
        rpr.append(rstyle)

    if highlight:
        hi = OxmlElement("w:highlight")
        hi.set(qn("w:val"), "yellow")
        rpr.append(hi)

    if bold:
        rpr.append(OxmlElement("w:b"))

    if size_pt is not None:
        sz = OxmlElement("w:sz")
        sz.set(qn("w:val"), str(size_pt * 2))
        rpr.append(sz)

    if color_hex:
        color = OxmlElement("w:color")
        color.set(qn("w:val"), color_hex)
        rpr.append(color)

    if underline is not None:
        u = OxmlElement("w:u")
        u.set(qn("w:val"), "single" if underline else "none")
        rpr.append(u)

    if len(rpr):
        r.append(rpr)

    t = OxmlElement("w:t")
    t.text = text
    if text.startswith(" ") or text.endswith(" "):
        t.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
    r.append(t)

    return r


def _make_internal_hyperlink(
    text: str,
    anchor: str,
    *,
    highlight: bool = False,
    hyperlink_style: bool = True,
    bold: bool = False,
    size_pt: int | None = None,
    color_hex: str | None = None,
    underline: bool | None = None,
) -> OxmlElement:
    link = OxmlElement("w:hyperlink")
    link.set(qn("w:anchor"), anchor)
    link.append(
        _make_run(
            text,
            highlight=highlight,
            hyperlink_style=hyperlink_style,
            bold=bold,
            size_pt=size_pt,
            color_hex=color_hex,
            underline=underline,
        )
    )
    return link


def _link_first_in_paragraph(
    paragraph, needle: str, anchor: str, source_anchor: str, source_bookmark_id: int
) -> bool:
    if not needle:
        return False

    for run in paragraph.runs:
        text = run.text or ""
        idx = text.find(needle)
        if idx == -1:
            continue

        before = text[:idx]
        match = text[idx : idx + len(needle)]
        after = text[idx + len(needle) :]

        run.text = before
        current = run._r

        match_link = _make_internal_hyperlink(match, anchor, highlight=True)
        current.addnext(match_link)
        current = match_link

        if after:
            tail_r = _make_run(after)
            current.addnext(tail_r)

        # Mark source text location so heading can link back to this exact place.
        start = OxmlElement("w:bookmarkStart")
        start.set(qn("w:id"), str(source_bookmark_id))
        start.set(qn("w:name"), source_anchor)
        end = OxmlElement("w:bookmarkEnd")
        end.set(qn("w:id"), str(source_bookmark_id))
        paragraph._p.insert(paragraph._p.index(match_link), start)
        paragraph._p.insert(paragraph._p.index(match_link) + 1, end)

        return True
    return False


def _link_selected_text(
    doc: Document, selected: str, anchor: str, source_anchor: str, source_bookmark_id: int
) -> bool:
    query = (selected or "").strip()
    if not query:
        return False
    for p in doc.paragraphs:
        if _link_first_in_paragraph(p, query, anchor, source_anchor, source_bookmark_id):
            return True
    return False


def _insert_bookmark(paragraph, name: str, bookmark_id: int) -> None:
    start = OxmlElement("w:bookmarkStart")
    start.set(qn("w:id"), str(bookmark_id))
    start.set(qn("w:name"), name)
    end = OxmlElement("w:bookmarkEnd")
    end.set(qn("w:id"), str(bookmark_id))
    paragraph._p.insert(0, start)
    paragraph._p.append(end)


def main() -> None:
    if len(sys.argv) < 4:
        print("usage: append_docx_review_comments.py <in.docx> <out.docx> <threads.json>", file=sys.stderr)
        sys.exit(2)

    src, out, jpath = sys.argv[1], sys.argv[2], sys.argv[3]

    with open(jpath, encoding="utf-8") as f:
        data = json.load(f)

    doc = Document(src)
    _style_base_document(doc)
    threads = data.get("threads", [])

    # Link selected text in body to thread section bookmark in appendix.
    anchors = []
    source_anchors = []
    for i, thread in enumerate(threads, 1):
        anchor = f"review_comment_{i}"
        source_anchor = f"selected_text_{i}"
        anchors.append(anchor)
        source_anchors.append(source_anchor)
        _link_selected_text(
            doc,
            thread.get("selectedText", ""),
            anchor,
            source_anchor,
            2000 + i,
        )

    doc.add_page_break()
    title = _bold_heading(doc, "Review Comments", 28)
    title.alignment = WD_ALIGN_PARAGRAPH.LEFT
    title.runs[0].font.color.rgb = RGBColor(30, 41, 59)
    subtitle = doc.add_paragraph()
    subtitle_run = subtitle.add_run(
        f"Total threads: {len(threads)}   |   Exported on: {_fmt_dt(datetime.utcnow().isoformat())}"
    )
    subtitle_run.italic = True
    subtitle_run.font.size = Pt(10)
    subtitle_run.font.color.rgb = RGBColor(100, 116, 139)
    _add_spacer(doc)

    bookmark_id = 1000
    for i, thread in enumerate(threads, 1):
        sel = thread.get("selectedText", "") or "(no selection text)"
        heading = doc.add_paragraph()
        heading_link = _make_internal_hyperlink(
            sel,
            source_anchors[i - 1],
            hyperlink_style=False,
            bold=True,
            size_pt=16,
            color_hex="1F4E79",
            underline=False,
        )
        heading._p.append(heading_link)
        heading.paragraph_format.space_before = Pt(6)
        heading.paragraph_format.space_after = Pt(2)
        _insert_bookmark(heading, anchors[i - 1], bookmark_id)
        bookmark_id += 1

        annotation_author = thread.get("annotationAuthor", "Unknown")
        page_number = thread.get("pageNumber", 1)
        selected_at = thread.get("createdAt")
        comment_items = thread.get("comments", [])

        meta = doc.add_paragraph()
        _append_label_value(meta, "Annotated by: ", annotation_author)
        meta.add_run("   ")
        _append_label_value(meta, "Date: ", _fmt_dt(selected_at))

        selected = doc.add_paragraph()
        _append_label_value(selected, "Selected text: ", sel)

        section = doc.add_paragraph()
        _append_label_value(section, "Conversation: ", f"{len(comment_items)} comment(s)")
        _add_spacer(doc)

        if not comment_items:
            _comment_box(
                doc,
                author=annotation_author,
                created_at=selected_at,
                page_number=page_number,
                body="No comments in this thread.",
            )
        else:
            for c in comment_items:
                author = c.get("author", "Unknown")
                body = (c.get("text", "") or "").strip() or "(empty)"
                _comment_box(
                    doc,
                    author=author,
                    created_at=c.get("createdAt"),
                    page_number=page_number,
                    body=body,
                )

        divider = doc.add_paragraph()
        divider_run = divider.add_run("_" * 70)
        divider_run.font.color.rgb = RGBColor(180, 180, 180)
        _add_spacer(doc)

    doc.save(out)


if __name__ == "__main__":
    main()
