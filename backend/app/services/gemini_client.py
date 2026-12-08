import json
import uuid
from pathlib import Path
from typing import Any, Dict, List

from google import genai
from google.genai import types
from PIL import Image
from pydantic import BaseModel, Field

from ..config import AppConfig


class DetectedBubble(BaseModel):
    box_2d: List[int] = Field(
        description="Bounding box in [ymin, xmin, ymax, xmax] normalized to 0-1000 integer coordinates."
    )
    original_text: str = Field(description="Original English text detected inside the box.")
    translated_text: str = Field(description="Natural Simplified Chinese translation.")
    category: str = Field(description="One of: dialogue, narration, thought, sfx, title")
    bg_complexity: str = Field(description="One of: solid, complex")


class PageTranslationResponse(BaseModel):
    bubbles: List[DetectedBubble] = Field(default_factory=list)
    new_glossary: Dict[str, str] = Field(
        default_factory=dict,
        description="Optional newly discovered character names or key terms mapped from English to Chinese.",
    )


def _build_prompt(
    cfg: AppConfig,
    glossary: Dict[str, str],
    prev_context: List[str],
) -> str:
    style_desc = {
        "colloquial": "自然流畅、贴合角色性格与漫画语气的中文口语化意译，避免生硬的翻译腔。",
        "literal": "忠实原意、准确克制的中文直译。",
        "custom": cfg.custom_prompt or "自然流畅的简体中文漫画翻译。",
    }.get(cfg.translation_style, "自然流畅的简体中文漫画翻译。")

    sfx_instruction = {
        "annotate": "对于拟声词（category='sfx'），请正常定位并给出简短传神的中文拟声词翻译（如 轰！、咔嚓），后续排版会在原图旁加小字注释。",
        "replace": "对于拟声词（category='sfx'），请精确定位其区域并给出简短传神的中文拟声词翻译，用于直接替换。",
        "skip": "忽略所有纯拟声词（SFX），不要在 bubbles 中返回它们。",
    }.get(cfg.sfx_mode, "")

    parts = [
        "你是一位专业的英文漫画汉化专家。请识别这张漫画页面中所有的英文文本区域（对话气泡、旁白方框、内心独白、标题等），并翻译成简体中文。",
        f"翻译风格要求：{style_desc}",
        sfx_instruction,
        "坐标要求：box_2d 必须严格使用 [ymin, xmin, ymax, xmax] 格式，范围 0~1000 的整数，尽量紧密包裹文字本身或气泡内可用文字区。",
        "bg_complexity：如果文字在纯白/纯黑/纯色气泡内，填 'solid'；如果压在复杂画面、渐变或网点上，填 'complex'。",
        "按美漫正常阅读顺序（从上到下、从左到右）排列 bubbles。",
    ]

    if glossary:
        parts.append(f"请严格遵守以下角色名与术语表：{json.dumps(glossary, ensure_ascii=False)}")
    if prev_context:
        joined = "\n".join(prev_context[-8:])
        parts.append(f"前文对话上下文（供保持语气和人称连贯参考）：\n{joined}")

    return "\n\n".join(p for p in parts if p)


def translate_page_with_gemini(
    image_path: str,
    cfg: AppConfig,
    glossary: Dict[str, str],
    prev_context: List[str],
) -> Dict[str, Any]:
    if not cfg.api_key:
        raise ValueError("尚未配置 Gemini API Key，请先在右上角「设置」中填写。")

    http_options = types.HttpOptions(base_url=cfg.base_url) if cfg.base_url.strip() else None
    client = genai.Client(api_key=cfg.api_key.strip(), http_options=http_options)

    img = Image.open(image_path).convert("RGB")
    prompt = _build_prompt(cfg, glossary, prev_context)

    response = client.models.generate_content(
        model=cfg.model_name.strip() or "gemini-2.5-flash",
        contents=[img, prompt],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=PageTranslationResponse,
            temperature=0.3,
        ),
    )

    raw_text = response.text or "{}"
    parsed = PageTranslationResponse.model_validate_json(raw_text)

    bubbles: List[Dict[str, Any]] = []
    for b in parsed.bubbles:
        if len(b.box_2d) != 4:
            continue
        ymin, xmin, ymax, xmax = [max(0, min(1000, int(v))) for v in b.box_2d]
        if ymax <= ymin or xmax <= xmin:
            continue
        bubbles.append(
            {
                "id": uuid.uuid4().hex[:8],
                "box_2d": [ymin, xmin, ymax, xmax],
                "original_text": b.original_text.strip(),
                "translated_text": b.translated_text.strip(),
                "category": b.category if b.category in {"dialogue", "narration", "thought", "sfx", "title"} else "dialogue",
                "bg_complexity": b.bg_complexity if b.bg_complexity in {"solid", "complex"} else "solid",
                "font_scale": 1.0,
            }
        )

    return {
        "bubbles": bubbles,
        "new_glossary": parsed.new_glossary or {},
    }
