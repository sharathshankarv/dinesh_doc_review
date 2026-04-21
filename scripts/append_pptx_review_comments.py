#!/usr/bin/env python3
"""Append review-comment slides to an existing PPTX.

Usage:
  python3 append_pptx_review_comments.py <input.pptx> <output.pptx> <threads.json>
"""

from __future__ import annotations

import json
import sys
from datetime import datetime

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_AUTO_SHAPE_TYPE
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.oxml.xmlchemy import OxmlElement
from pptx.util import Inches, Pt


TITLE_BLUE = RGBColor(47, 85, 151)
ACCENT_BLUE = RGBColor(61, 81, 181)
LIGHT_BLUE = RGBColor(243, 246, 251)
BORDER_GREY = RGBColor(210, 215, 223)
TEXT_DARK = RGBColor(31, 41, 55)
TEXT_MUTED = RGBColor(100, 116, 139)


def _fmt_dt(value: str | None) -> str:
    if not value:
        return "-"
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt.strftime("%d %b %Y, %I:%M %p")
    except Exception:
        return str(value)


def _clear_text_frame(text_frame):
    text_frame.clear()
    if text_frame.paragraphs:
        text_frame.paragraphs[0].text = ""


def _set_shape_fill(shape, rgb: RGBColor) -> None:
    fill = shape.fill
    fill.solid()
    fill.fore_color.rgb = rgb


def _set_shape_line(shape, rgb: RGBColor, width_pt: float = 1.0) -> None:
    shape.line.color.rgb = rgb
    shape.line.width = Pt(width_pt)


def _set_shape_invisible_click_fill(shape) -> None:
    """Make a shape clickable but visually transparent in PPT XML."""
    sp_pr = shape._element.spPr
    for child in list(sp_pr):
        if child.tag.endswith("solidFill") or child.tag.endswith("gradFill") or child.tag.endswith("pattFill") or child.tag.endswith("blipFill") or child.tag.endswith("noFill"):
            sp_pr.remove(child)

    solid_fill = OxmlElement("a:solidFill")
    srgb = OxmlElement("a:srgbClr")
    srgb.set("val", "FFFFFF")
    alpha = OxmlElement("a:alpha")
    alpha.set("val", "0")
    srgb.append(alpha)
    solid_fill.append(srgb)
    sp_pr.append(solid_fill)

    parent = shape._element
    for child in list(parent):
        if child.tag.endswith("style"):
            parent.remove(child)


def _make_slide_standalone(slide) -> None:
    """Hide master/layout artifacts so only explicit review content is shown."""
    # Force a clean white background for this slide.
    bg_fill = slide.background.fill
    bg_fill.solid()
    bg_fill.fore_color.rgb = RGBColor(255, 255, 255)

    # Hide master shapes/placeholders (logos, headers, footers, date, etc.).
    slide._element.set("showMasterSp", "0")
    slide._element.set("showMasterPh", "0")


def _remove_all_slide_shapes(slide) -> None:
    sp_tree = slide.shapes._spTree
    for shape in list(slide.shapes):
        el = shape._element
        if el in sp_tree:
            sp_tree.remove(el)


def _add_blank_appendix_slide(prs, thread, source_slide=None):
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    _make_slide_standalone(slide)
    _remove_all_slide_shapes(slide)

    slide_w = prs.slide_width
    text = (thread.get("selectedText", "") or "").strip() or "(no selection text)"
    page_number = thread.get("pageNumber", "-")
    comments = thread.get("comments") or []
    message_count = len(comments)
    fallback_author = thread.get("annotationAuthor", "Unknown")
    fallback_created_at = thread.get("createdAt")

    card_left = Inches(0.5)
    card_top = Inches(0.75)
    card_w = slide_w - Inches(1.0)
    card_h = Inches(5.9)

    card = slide.shapes.add_shape(MSO_AUTO_SHAPE_TYPE.RECTANGLE, card_left, card_top, card_w, card_h)
    _set_shape_fill(card, RGBColor(255, 255, 255))
    _set_shape_line(card, BORDER_GREY, 1.0)

    # Left accent line similar to the sample.
    accent = slide.shapes.add_shape(MSO_AUTO_SHAPE_TYPE.RECTANGLE, card_left, card_top, Inches(0.05), card_h)
    _set_shape_fill(accent, ACCENT_BLUE)
    accent.line.fill.background()

    # Top row: explicit label plus selected text with enough vertical space
    # to avoid clipping across PowerPoint renderers.
    _add_textbox(
        slide,
        card_left + Inches(0.12),
        card_top + Inches(0.08),
        Inches(1.2),
        Inches(0.22),
        "Annotated text",
        size=10,
        bold=False,
        color=TEXT_MUTED,
        margin=0.02,
    )
    annotated_text_box = _add_textbox(
        slide,
        card_left + Inches(1.35),
        card_top + Inches(0.03),
        card_w - Inches(2.3),
        Inches(0.42),
        text,
        size=14,
        bold=False,
        color=TEXT_DARK,
        margin=0.02,
        valign=MSO_ANCHOR.MIDDLE,
    )
    if source_slide is not None:
        annotated_text_box.click_action.target_slide = source_slide
    page_badge = slide.shapes.add_shape(
        MSO_AUTO_SHAPE_TYPE.ROUNDED_RECTANGLE,
        card_left + card_w - Inches(0.85),
        card_top + Inches(0.1),
        Inches(0.55),
        Inches(0.25),
    )
    _set_shape_fill(page_badge, RGBColor(241, 245, 249))
    _set_shape_line(page_badge, BORDER_GREY, 0.7)
    page_badge.adjustments[0] = 0.12
    _add_textbox(
        slide,
        card_left + card_w - Inches(0.83),
        card_top + Inches(0.09),
        Inches(0.51),
        Inches(0.23),
        f"p.{page_number}",
        size=10,
        bold=False,
        color=TEXT_MUTED,
        align=PP_ALIGN.CENTER,
        valign=MSO_ANCHOR.MIDDLE,
        margin=0.02,
    )

    # Divider below top row.
    divider = slide.shapes.add_shape(
        MSO_AUTO_SHAPE_TYPE.RECTANGLE,
        card_left + Inches(0.1),
        card_top + Inches(0.46),
        card_w - Inches(0.2),
        Inches(0.01),
    )
    _set_shape_fill(divider, BORDER_GREY)
    divider.line.fill.background()

    _add_textbox(
        slide,
        card_left + Inches(0.12),
        card_top + Inches(0.56),
        Inches(3.2),
        Inches(0.22),
        "Conversation",
        size=10,
        bold=True,
        color=TEXT_MUTED,
    )
    _add_textbox(
        slide,
        card_left + card_w - Inches(1.45),
        card_top + Inches(0.56),
        Inches(1.2),
        Inches(0.22),
        f"{message_count} message" + ("" if message_count == 1 else "s"),
        size=10,
        bold=False,
        color=TEXT_MUTED,
        align=PP_ALIGN.RIGHT,
    )
    _add_conversation_thread(
        slide,
        card_left + Inches(0.12),
        card_top + Inches(0.78),
        card_w - Inches(0.24),
        card_h - Inches(0.95),
        comments,
        fallback_author,
        fallback_created_at,
    )

    return slide


def _add_textbox(slide, left, top, width, height, text, *, size=18, bold=False, color=TEXT_DARK,
                 align=PP_ALIGN.LEFT, font_name="Calibri", margin=0.08, valign=MSO_ANCHOR.TOP):
    box = slide.shapes.add_textbox(left, top, width, height)
    tf = box.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(margin)
    tf.margin_right = Inches(margin)
    tf.margin_top = Inches(margin)
    tf.margin_bottom = Inches(margin)
    tf.vertical_anchor = valign
    _clear_text_frame(tf)
    p = tf.paragraphs[0]
    p.alignment = align
    run = p.add_run()
    run.text = text
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = color
    run.font.name = font_name
    return box


def _add_conversation_thread(slide, left, top, width, height, comments, fallback_author, fallback_created_at):
    box = slide.shapes.add_textbox(left, top, width, height)
    tf = box.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(0.02)
    tf.margin_right = Inches(0.02)
    tf.margin_top = Inches(0.02)
    tf.margin_bottom = Inches(0.02)
    tf.vertical_anchor = MSO_ANCHOR.TOP
    tf.clear()

    thread_comments = comments or [{
        "author": fallback_author,
        "text": "No comments in this thread.",
        "createdAt": fallback_created_at,
    }]

    for index, comment in enumerate(thread_comments):
        meta = tf.paragraphs[0] if index == 0 else tf.add_paragraph()
        meta.space_before = Pt(0)
        meta.space_after = Pt(2)
        meta_run = meta.add_run()
        meta_run.text = f"{comment.get('author') or fallback_author}  ·  {_fmt_dt(comment.get('createdAt') or fallback_created_at)}"
        meta_run.font.size = Pt(11)
        meta_run.font.bold = True
        meta_run.font.color.rgb = TEXT_DARK
        meta_run.font.name = "Calibri"

        body = tf.add_paragraph()
        body.space_before = Pt(0)
        body.space_after = Pt(10)
        body_run = body.add_run()
        body_run.text = f"Comment: {(comment.get('text', '') or '').strip() or '(empty)'}"
        body_run.font.size = Pt(13)
        body_run.font.bold = False
        body_run.font.color.rgb = TEXT_DARK
        body_run.font.name = "Calibri"

    return box


def _add_comment_card(slide, left, top, width, height, *, author, created_at, page_number, body):
    card = slide.shapes.add_shape(MSO_AUTO_SHAPE_TYPE.ROUNDED_RECTANGLE, left, top, width, height)
    _set_shape_fill(card, RGBColor(255, 255, 255))
    _set_shape_line(card, BORDER_GREY, 1.2)
    card.adjustments[0] = 0.08

    header_h = Inches(0.55)
    header = slide.shapes.add_shape(MSO_AUTO_SHAPE_TYPE.ROUNDED_RECTANGLE, left, top, width, header_h)
    _set_shape_fill(header, LIGHT_BLUE)
    _set_shape_line(header, LIGHT_BLUE, 0.5)
    header.adjustments[0] = 0.08

    _add_textbox(
        slide,
        left + Inches(0.12),
        top + Inches(0.06),
        width - Inches(1.7),
        Inches(0.35),
        f"Conversation: {author} | {_fmt_dt(created_at)}",
        size=10,
        bold=True,
        color=ACCENT_BLUE,
        valign=MSO_ANCHOR.MIDDLE,
    )
    _add_textbox(
        slide,
        left + width - Inches(1.35),
        top + Inches(0.06),
        Inches(1.15),
        Inches(0.35),
        f"Page {page_number if page_number else '-'}",
        size=10,
        bold=True,
        color=ACCENT_BLUE,
        align=PP_ALIGN.RIGHT,
        valign=MSO_ANCHOR.MIDDLE,
    )

    _add_textbox(
        slide,
        left + Inches(0.14),
        top + header_h + Inches(0.08),
        width - Inches(0.28),
        height - header_h - Inches(0.16),
        f"Comment: {body or '(empty)'}",
        size=10,
        bold=False,
        color=TEXT_DARK,
    )


def _highlight_original_selection(prs, threads, review_slides):
    """Apply highlight + click target on original slides from stored annotation rects."""
    for idx, thread in enumerate(threads):
        page_number = int(thread.get("pageNumber", 0) or 0)
        if page_number <= 0 or page_number > len(prs.slides):
            continue
        slide = prs.slides[page_number - 1]
        target_review_slide = review_slides[idx] if idx < len(review_slides) else None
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

            hl = slide.shapes.add_shape(
                MSO_AUTO_SHAPE_TYPE.RECTANGLE,
                left,
                top,
                width,
                height,
            )
            _set_shape_fill(hl, RGBColor(255, 235, 120))
            hl.fill.transparency = 0.45
            hl.line.fill.background()

            # Keep text readable by sending the visible highlight behind
            # slide content.
            sp = hl._element
            sp.getparent().remove(sp)
            slide.shapes._spTree.insert(2, sp)

            # Put a nearly invisible hit area above the text. Using the same
            # yellow tone avoids the white-box artifact some PPT viewers show
            # for fully transparent white overlays.
            if target_review_slide is not None:
                link_shape = slide.shapes.add_shape(
                    MSO_AUTO_SHAPE_TYPE.RECTANGLE,
                    left,
                    top,
                    width,
                    height,
                )
                # Keep a clickable hit area without visually blocking text.
                _set_shape_invisible_click_fill(link_shape)
                link_shape.line.fill.background()
                link_shape.click_action.target_slide = target_review_slide


def _add_review_slide(prs, thread, index, total):
    layout = prs.slide_layouts[6]
    slide = prs.slides.add_slide(layout)
    _make_slide_standalone(slide)

    slide_w = prs.slide_width
    slide_h = prs.slide_height

    title_band = slide.shapes.add_shape(MSO_AUTO_SHAPE_TYPE.RECTANGLE, 0, 0, slide_w, Inches(1.0))
    _set_shape_fill(title_band, TITLE_BLUE)
    _set_shape_line(title_band, TITLE_BLUE, 0.5)

    selected_text = thread.get("selectedText", "") or "(no selection text)"
    _add_textbox(
        slide,
        Inches(0.45),
        Inches(0.15),
        slide_w - Inches(0.9),
        Inches(0.55),
        f"Annotated text: {selected_text}",
        size=16,
        bold=True,
        color=RGBColor(255, 255, 255),
    )
    _add_textbox(
        slide,
        Inches(0.48),
        Inches(0.68),
        slide_w - Inches(0.96),
        Inches(0.2),
        f"Review comment {index} of {total}",
        size=10,
        bold=False,
        color=RGBColor(230, 235, 255),
    )

    _add_textbox(
        slide,
        Inches(0.6),
        Inches(1.2),
        slide_w - Inches(1.2),
        Inches(0.32),
        f"Annotated by: {thread.get('annotationAuthor', 'Unknown')}   |   Date: {_fmt_dt(thread.get('createdAt'))}",
        size=11,
        bold=False,
        color=TEXT_MUTED,
    )

    comments = thread.get("comments", [])
    if not comments:
      comments = [{
          "author": thread.get("annotationAuthor", "Unknown"),
          "text": "No comments in this thread.",
          "createdAt": thread.get("createdAt"),
      }]

    top = 1.8
    card_h = 1.0
    gap = 0.12
    for comment in comments:
        if top + card_h > 7.25:
            break
        _add_comment_card(
            slide,
            Inches(0.65),
            Inches(top),
            slide_w - Inches(1.3),
            Inches(card_h),
            author=comment.get("author", "Unknown"),
            created_at=comment.get("createdAt"),
            page_number=thread.get("pageNumber", 1),
            body=(comment.get("text", "") or "").strip() or "(empty)",
        )
        top += card_h + gap

    return slide


def main() -> None:
    if len(sys.argv) < 4:
        print("usage: append_pptx_review_comments.py <in.pptx> <out.pptx> <threads.json>", file=sys.stderr)
        sys.exit(2)

    src, out, jpath = sys.argv[1], sys.argv[2], sys.argv[3]
    with open(jpath, encoding="utf-8") as f:
        data = json.load(f)

    prs = Presentation(src)
    threads = data.get("threads", [])

    review_slides = []
    for thread in threads:
        page_number = int(thread.get("pageNumber", 0) or 0)
        source_slide = prs.slides[page_number - 1] if 0 < page_number <= len(prs.slides) else None
        review_slides.append(_add_blank_appendix_slide(prs, thread, source_slide))

    _highlight_original_selection(prs, threads, review_slides)

    prs.save(out)


if __name__ == "__main__":
    main()
