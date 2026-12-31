import base64
import io
import json
import os
import re
import time

from dotenv import dotenv_values, load_dotenv
from google import genai
from groq import Groq

try:
    from pypdf import PdfReader
except ImportError:
    PdfReader = None

try:
    from docx import Document
except ImportError:
    Document = None


PROJECT_DIR = os.path.dirname(os.path.abspath(__file__))
ENV_PATH = os.path.join(PROJECT_DIR, ".env")
load_dotenv(ENV_PATH)
_DOTENV = dotenv_values(ENV_PATH)


def _read_setting(*names):
    for source in (os.environ, _DOTENV):
        for name in names:
            for key, value in source.items():
                if key.lower() == name.lower() and value:
                    return str(value).strip()
    return None


GEMINI_API_KEY = _read_setting("GEMINI_API_KEY", "Gemini_API_KEY")
GROQ_API_KEY = _read_setting("GROQ_API_KEY", "Groq_API_KEY")

GEMINI_MODEL = os.getenv("GEMINI_MODEL") or "gemini-helium"
GROQ_MODEL = os.getenv("GROQ_MODEL") or "openai/gpt-oss-120b"

PROVIDER_OPTIONS = ("Gemini", "Groq")
MODEL_BY_PROVIDER = {"Gemini": GEMINI_MODEL, "Groq": GROQ_MODEL}

TEXT_EXTENSIONS = {".txt", ".md", ".markdown", ".csv", ".json", ".log"}
DOCX_EXTENSIONS = {".docx"}
PDF_EXTENSIONS = {".pdf"}
IMAGE_MIME_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".gif": "image/gif",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
}
SUPPORTED_EXTENSIONS = sorted(
    TEXT_EXTENSIONS | DOCX_EXTENSIONS | PDF_EXTENSIONS | set(IMAGE_MIME_TYPES)
)
MAX_FILE_MB = 16

SECTION_TITLES = (
    ("candidate_overview", "Candidate Overview"),
    ("contact_information", "Contact Information"),
    ("education", "Education"),
    ("technical_skills", "Technical Skills"),
    ("work_experience", "Work Experience"),
    ("projects", "Projects"),
    ("certifications", "Certifications"),
    ("key_achievements", "Key Achievements"),
)

SECTION_ALIASES = {
    "candidate_overview": (
        "candidate_overview",
        "candidate overview",
        "candidate summary",
        "professional summary",
        "overview",
        "summary",
        "profile",
    ),
    "contact_information": (
        "contact_information",
        "contact information",
        "contact_details",
        "contact details",
        "contact",
        "contact_info",
    ),
    "education": ("education", "education_details", "academics", "educational_background"),
    "technical_skills": (
        "technical_skills",
        "technical skills",
        "skills",
        "skill_set",
        "core_skills",
        "skills_and_tools",
    ),
    "work_experience": (
        "work_experience",
        "work experience",
        "experience",
        "professional_experience",
        "employment_history",
        "employment",
    ),
    "projects": ("projects", "project_experience", "personal_projects", "key_projects"),
    "certifications": (
        "certifications",
        "certificates",
        "licenses_and_certifications",
        "certification",
    ),
    "key_achievements": (
        "key_achievements",
        "key achievements",
        "achievements",
        "accomplishments",
        "awards_and_achievements",
        "awards",
    ),
}

EXTRACTION_PROMPT = """You are an expert resume parser and career-profile analyst.
Read the resume carefully and extract the most important information into a structured summary.

Return ONLY a single valid JSON object. Do not wrap it in markdown fences and do not add any text before or after it.
Use exactly these top-level keys:
{
  "candidate_overview": "...",
  "contact_information": {
    "name": "...",
    "email": "...",
    "phone": "...",
    "location": "...",
    "linkedin": "...",
    "portfolio": "...",
    "other_links": ["..."]
  },
  "education": [
    {"institution": "...", "degree": "...", "field_of_study": "...", "dates": "...", "details": "..."}
  ],
  "technical_skills": {
    "languages": ["..."],
    "frameworks_and_libraries": ["..."],
    "tools_and_platforms": ["..."],
    "databases": ["..."],
    "other": ["..."]
  },
  "work_experience": [
    {"company": "...", "role": "...", "dates": "...", "location": "...", "highlights": ["..."]}
  ],
  "projects": [
    {"name": "...", "description": "...", "technologies": ["..."], "highlights": ["..."]}
  ],
  "certifications": [
    {"name": "...", "issuer": "...", "date": "..."}
  ],
  "key_achievements": ["..."]
}

Rules:
- Extract only facts that are explicitly present in the resume. Never invent or assume details.
- candidate_overview: 2-3 concise sentences describing the candidate's profile, focus area, and strongest qualifications.
- contact_information: copy name, email, phone, location, LinkedIn, portfolio, and any other links exactly as written.
- education, work_experience, projects, and certifications: one object per entry, newest first where dates are available.
- technical_skills: group skills into the most suitable categories, keep original spelling, and remove duplicates.
- work_experience and projects: keep concise, achievement-focused bullet points including metrics and impact when stated.
- key_achievements: awards, rankings, notable recognitions, publications, or standout results.
- If information is missing, use "" for a text field or [] for a list. Do not use null.
- Always include all eight top-level keys, even when a section is empty.
- Return valid JSON only."""

IMAGE_EXTRACTION_PROMPT = (
    f"{EXTRACTION_PROMPT}\n\n"
    "The resume is attached as an image. Read every part of the image carefully, including "
    "small text, dates, numbers, contact details, and skills, then return the JSON."
)

DOCUMENT_EXTRACTION_PROMPT = (
    f"{EXTRACTION_PROMPT}\n\n"
    "The resume is attached as a PDF document. Read every page carefully and return the JSON."
)

IMAGE_OCR_PROMPT = """You are an accurate OCR engine.
Transcribe ALL text from this resume image exactly as it appears. Preserve section order, line breaks, headings, bullet points, dates, numbers, and contact links. Return plain text only with no commentary or markdown fences."""

DOCUMENT_OCR_PROMPT = """You are an accurate OCR engine.
Transcribe ALL text from this resume PDF exactly as it appears, page by page. Preserve section order, line breaks, headings, bullet points, dates, numbers, and contact links. Return plain text only with no commentary or markdown fences."""

_gemini_client = None
_groq_client = None


def _get_gemini_client():
    global _gemini_client
    if not GEMINI_API_KEY:
        raise RuntimeError(
            "GEMINI_API_KEY is not set. Add it to the .env file and restart the app."
        )
    if _gemini_client is None:
        _gemini_client = genai.Client(api_key=GEMINI_API_KEY)
    return _gemini_client


def _get_groq_client():
    global _groq_client
    if not GROQ_API_KEY:
        raise RuntimeError(
            "GROQ_API_KEY is not set. Add it to the .env file and restart the app."
        )
    if _groq_client is None:
        _groq_client = Groq(api_key=GROQ_API_KEY, timeout=90)
    return _groq_client


def _gemini_call(prompt, attachments=None, json_mode=False):
    content = [{"type": "text", "text": prompt}]
    for kind, mime_type, data in attachments or []:
        content.append(
            {
                "type": kind,
                "mime_type": mime_type,
                "data": base64.b64encode(data).decode("ascii"),
            }
        )
    request = {
        "model": GEMINI_MODEL,
        "input": content if attachments else prompt,
        "timeout": 180,
    }
    if json_mode:
        request["response_format"] = {"type": "text", "mime_type": "application/json"}
    interaction = _get_gemini_client().interactions.create(**request)
    return (getattr(interaction, "output_text", None) or "").strip()


def _groq_call(prompt, json_mode=False):
    system_prompt = (
        "You are an expert resume parser. Follow the user's instructions exactly and return valid JSON only."
        if json_mode
        else "You are an accurate OCR engine. Transcribe the provided content faithfully."
    )
    request = {
        "model": GROQ_MODEL,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": prompt},
        ],
    }
    if json_mode:
        request["response_format"] = {"type": "json_object"}
    completion = _get_groq_client().chat.completions.create(**request)
    if not completion.choices:
        return ""
    return (completion.choices[0].message.content or "").strip()


def normalize_provider(provider):
    if not isinstance(provider, str) or not provider.strip():
        raise ValueError("Choose a provider: Gemini or Groq.")
    key = provider.strip().lower()
    for option in PROVIDER_OPTIONS:
        if option.lower() == key:
            return option
    aliases = {"google": "Gemini", "google gemini": "Gemini", "groq ai": "Groq"}
    if key in aliases:
        return aliases[key]
    raise ValueError(f"Unknown provider '{provider}'. Choose Gemini or Groq.")


def _decode_text(data):
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            return data.decode("utf-16")
        except UnicodeDecodeError:
            pass
    if b"\x00" in data:
        raise ValueError("Unsupported binary file. Upload a PDF, DOCX, or image instead.")
    for encoding in ("utf-8-sig", "utf-16", "cp1252", "latin-1"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise ValueError("Could not decode this file as text.")


def _read_pdf(data):
    if PdfReader is None:
        raise RuntimeError("pypdf is not installed. Run: pip install pypdf")
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            try:
                reader.decrypt("")
            except Exception as exc:
                raise ValueError("This PDF is password-protected and cannot be read.") from exc
        pages = [(page.extract_text() or "").strip() for page in reader.pages]
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(
            "Could not read this PDF. It may be corrupted or password-protected."
        ) from exc
    return "\n\n".join(page for page in pages if page)


def _read_docx(data):
    if Document is None:
        raise RuntimeError("python-docx is not installed. Run: pip install python-docx")
    try:
        document = Document(io.BytesIO(data))
    except Exception as exc:
        raise ValueError(
            "Could not read this DOCX file. Make sure it is a valid Word document."
        ) from exc
    lines = []
    for section in document.sections:
        for paragraph in section.header.paragraphs:
            if paragraph.text.strip():
                lines.append(paragraph.text.strip())
    for paragraph in document.paragraphs:
        if paragraph.text.strip():
            lines.append(paragraph.text.strip())
    for table in document.tables:
        for row in table.rows:
            cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
            if cells:
                lines.append(" | ".join(cells))
    return "\n".join(lines)


def _prepare_document(filename, data):
    extension = os.path.splitext(filename or "")[1].lower()
    if extension in TEXT_EXTENSIONS:
        return {
            "kind": "text",
            "source_type": "text",
            "text": _decode_text(data),
            "mime_type": "text/plain",
        }
    if extension in PDF_EXTENSIONS:
        text = _read_pdf(data)
        if text.strip():
            return {
                "kind": "text",
                "source_type": "pdf",
                "text": text,
                "mime_type": "application/pdf",
            }
        return {
            "kind": "document",
            "source_type": "pdf",
            "text": "",
            "mime_type": "application/pdf",
        }
    if extension in DOCX_EXTENSIONS:
        return {
            "kind": "text",
            "source_type": "docx",
            "text": _read_docx(data),
            "mime_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        }
    if extension == ".doc":
        raise ValueError(
            "Legacy .doc files are not supported. Save the resume as .docx or .pdf and upload again."
        )
    if extension in IMAGE_MIME_TYPES:
        return {
            "kind": "image",
            "source_type": "image",
            "text": "",
            "mime_type": IMAGE_MIME_TYPES[extension],
        }
    supported = ", ".join(SUPPORTED_EXTENSIONS)
    raise ValueError(
        f"Unsupported file type '{extension or 'unknown'}'. Supported types: {supported}."
    )


def _load_json(raw):
    text = (raw or "").strip().lstrip("\ufeff")
    if not text:
        return None
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.S | re.I)
    if fence:
        text = fence.group(1).strip()
    candidates = [text]
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        candidates.append(text[start : end + 1])
    for candidate in candidates:
        for attempt in (candidate, re.sub(r",\s*([}\]])", r"\1", candidate)):
            try:
                return json.loads(attempt)
            except (json.JSONDecodeError, TypeError):
                continue
    return None


def _key_token(key):
    return re.sub(r"[^a-z0-9]", "", str(key).lower())


def _pick(mapping, aliases):
    if not isinstance(mapping, dict):
        return None
    normalized = {_key_token(key): value for key, value in mapping.items()}
    for alias in aliases:
        token = _key_token(alias)
        if token in normalized:
            value = normalized[token]
            if value not in (None, "", [], {}):
                return value
    return None


def _clean_key(key):
    cleaned = re.sub(r"[^a-z0-9]+", "_", str(key).strip().lower()).strip("_")
    return cleaned or "details"


def _clean_str(value):
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, (int, float, bool)):
        return str(value)
    if isinstance(value, list):
        parts = [_clean_str(item) for item in value]
        return "; ".join(part for part in parts if part)
    if isinstance(value, dict):
        parts = []
        for key, item in value.items():
            cleaned = _clean_str(item)
            if cleaned:
                parts.append(f"{_labelize(key)}: {cleaned}")
        return "; ".join(parts)
    return str(value).strip()


def _labelize(key):
    text = str(key).replace("_", " ").strip()
    special = {
        "linkedin": "LinkedIn",
        "github": "GitHub",
        "gitlab": "GitLab",
        "email": "Email",
        "phone": "Phone",
        "url": "URL",
        "portfolio": "Portfolio",
        "cgpa": "CGPA",
        "gpa": "GPA",
        "id": "ID",
        "sql": "SQL",
        "aws": "AWS",
    }
    words = []
    for word in text.split():
        lower = word.lower()
        words.append(special.get(lower, word[:1].upper() + word[1:] if word else word))
    return " ".join(words)


def _clean_value(value):
    if isinstance(value, list):
        items = [_clean_str(item) for item in value]
        return [item for item in items if item]
    return _clean_str(value)


def _as_entries(value):
    if value is None or value == "" or value == [] or value == {}:
        return []
    if isinstance(value, str):
        return [{"details": value.strip()}] if value.strip() else []
    if isinstance(value, dict):
        value = [value]
    if not isinstance(value, list):
        cleaned = _clean_str(value)
        return [{"details": cleaned}] if cleaned else []
    entries = []
    for item in value:
        if isinstance(item, dict):
            entry = {}
            for key, raw_value in item.items():
                cleaned = _clean_value(raw_value)
                if cleaned in ("", [], None):
                    continue
                entry[_clean_key(key)] = cleaned
            if entry:
                entries.append(entry)
        else:
            cleaned = _clean_str(item)
            if cleaned:
                entries.append({"details": cleaned})
    return entries


def _normalize_skills(value):
    skills = {}
    if isinstance(value, dict):
        for key, raw_items in value.items():
            if isinstance(raw_items, str):
                items = [raw_items.strip()] if raw_items.strip() else []
            elif isinstance(raw_items, list):
                items = [_clean_str(item) for item in raw_items]
            else:
                items = _as_text_list(raw_items)
            items = [item for item in items if item]
            if items:
                skills[_clean_key(key)] = items
    elif isinstance(value, list):
        items = [_clean_str(item) for item in value]
        items = [item for item in items if item]
        if items:
            skills["skills"] = items
    elif isinstance(value, str) and value.strip():
        items = [part.strip() for part in re.split(r"[,;\n]", value) if part.strip()]
        if items:
            skills["skills"] = items
    return skills


def _as_text_list(value):
    if value is None:
        return []
    if isinstance(value, str):
        lines = []
        for line in value.splitlines():
            cleaned = re.sub(r"^\s*(?:[-*•]|\d+[.)])\s*", "", line).strip()
            if cleaned:
                lines.append(cleaned)
        return lines if lines else ([value.strip()] if value.strip() else [])
    if isinstance(value, list):
        result = []
        for item in value:
            cleaned = _clean_str(item)
            if cleaned:
                result.append(cleaned)
        return result
    cleaned = _clean_str(value)
    return [cleaned] if cleaned else []


def _normalize_contact(value):
    contact = {}
    if isinstance(value, dict):
        for key, raw_value in value.items():
            cleaned = _clean_value(raw_value)
            if cleaned in ("", [], None):
                continue
            contact[_clean_key(key)] = cleaned
    else:
        cleaned = _clean_str(value)
        if cleaned:
            contact["details"] = cleaned
    return contact


def _empty_result():
    return {
        "candidate_overview": "",
        "contact_information": {},
        "education": [],
        "technical_skills": {},
        "work_experience": [],
        "projects": [],
        "certifications": [],
        "key_achievements": [],
    }


def _normalize_result(data):
    result = _empty_result()
    overview = _pick(data, SECTION_ALIASES["candidate_overview"])
    result["candidate_overview"] = _clean_str(overview)
    result["contact_information"] = _normalize_contact(
        _pick(data, SECTION_ALIASES["contact_information"])
    )
    result["education"] = _as_entries(_pick(data, SECTION_ALIASES["education"]))
    result["technical_skills"] = _normalize_skills(
        _pick(data, SECTION_ALIASES["technical_skills"])
    )
    result["work_experience"] = _as_entries(_pick(data, SECTION_ALIASES["work_experience"]))
    result["projects"] = _as_entries(_pick(data, SECTION_ALIASES["projects"]))
    result["certifications"] = _as_entries(_pick(data, SECTION_ALIASES["certifications"]))
    achievements = _pick(data, SECTION_ALIASES["key_achievements"])
    if isinstance(achievements, list):
        result["key_achievements"] = [
            cleaned for cleaned in (_clean_str(item) for item in achievements) if cleaned
        ]
    elif isinstance(achievements, dict):
        result["key_achievements"] = [
            cleaned for cleaned in (_clean_str(item) for item in achievements.values()) if cleaned
        ]
    else:
        result["key_achievements"] = _as_text_list(achievements)
    return result


def _parse_and_normalize(raw):
    data = _load_json(raw)
    if not isinstance(data, dict):
        return _empty_result(), False
    has_section = any(
        _pick(data, aliases) is not None for aliases in SECTION_ALIASES.values()
    )
    if not has_section:
        for value in data.values():
            if isinstance(value, dict) and any(
                _pick(value, aliases) is not None for aliases in SECTION_ALIASES.values()
            ):
                data = value
                break
    result = _normalize_result(data)
    has_content = bool(
        result["candidate_overview"]
        or result["contact_information"]
        or result["education"]
        or result["technical_skills"]
        or result["work_experience"]
        or result["projects"]
        or result["certifications"]
        or result["key_achievements"]
    )
    return result, has_content


def _markdown_value(value):
    if isinstance(value, list):
        return ", ".join(_clean_str(item) for item in value if _clean_str(item))
    return _clean_str(value)


def result_to_markdown(result):
    lines = ["# Resume Summary", ""]
    titles = dict(SECTION_TITLES)
    for index, (key, title) in enumerate(SECTION_TITLES, start=1):
        lines.append(f"## {index}. {title}")
        lines.append("")
        value = result.get(key)
        if key == "candidate_overview":
            lines.append(_clean_str(value) or "Not mentioned in the resume.")
            lines.append("")
            continue
        if key == "contact_information":
            if isinstance(value, dict) and value:
                for field, field_value in value.items():
                    lines.append(f"- **{_labelize(field)}:** {_markdown_value(field_value)}")
            else:
                lines.append("Not mentioned in the resume.")
            lines.append("")
            continue
        if key == "technical_skills":
            if isinstance(value, dict) and value:
                for category, items in value.items():
                    lines.append(f"- **{_labelize(category)}:** {_markdown_value(items)}")
            else:
                lines.append("Not mentioned in the resume.")
            lines.append("")
            continue
        if key == "key_achievements":
            if value:
                for item in value:
                    lines.append(f"- {_markdown_value(item)}")
            else:
                lines.append("Not mentioned in the resume.")
            lines.append("")
            continue
        if value:
            for entry in value:
                if isinstance(entry, dict):
                    primary_keys = {
                        "education": ("institution", "degree", "details"),
                        "work_experience": ("company", "role", "highlights"),
                        "projects": ("name", "description", "highlights"),
                        "certifications": ("name", "issuer", "date"),
                    }.get(key, ())
                    title_text = ""
                    for primary in primary_keys:
                        candidate = entry.get(primary)
                        if isinstance(candidate, str) and candidate.strip():
                            title_text = candidate.strip()
                            break
                    if title_text and key in ("work_experience", "projects", "certifications"):
                        lines.append(f"### {title_text}")
                    for field, field_value in entry.items():
                        if isinstance(field_value, list):
                            lines.append(f"- **{_labelize(field)}:**")
                            for list_item in field_value:
                                lines.append(f"  - {_clean_str(list_item)}")
                        else:
                            lines.append(f"- **{_labelize(field)}:** {_clean_str(field_value)}")
                else:
                    lines.append(f"- {_clean_str(entry)}")
                lines.append("")
        else:
            lines.append("Not mentioned in the resume.")
            lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def extract_resume(filename, data, provider="Gemini"):
    started = time.time()
    if not data:
        raise ValueError("The uploaded file is empty.")
    provider = normalize_provider(provider)
    document = _prepare_document(filename, data)
    kind = document["kind"]
    model = MODEL_BY_PROVIDER[provider]
    used_gemini_ocr = False
    raw = ""

    if kind == "text":
        text = (document["text"] or "").strip()
        if not text:
            raise ValueError("No readable text found in this file.")
        prompt = f"{EXTRACTION_PROMPT}\n\nResume text:\n{text}"
        raw = _groq_call(prompt, json_mode=True) if provider == "Groq" else _gemini_call(prompt, json_mode=True)
    elif kind == "image":
        attachment = [("image", document["mime_type"], data)]
        if provider == "Gemini":
            raw = _gemini_call(IMAGE_EXTRACTION_PROMPT, attachments=attachment, json_mode=True)
        else:
            used_gemini_ocr = True
            transcript = _gemini_call(IMAGE_OCR_PROMPT, attachments=attachment, json_mode=False)
            if not transcript.strip():
                raise ValueError("Could not read any text from this image.")
            prompt = f"{EXTRACTION_PROMPT}\n\nResume text (OCR transcript):\n{transcript}"
            raw = _groq_call(prompt, json_mode=True)
    elif kind == "document":
        attachment = [("document", "application/pdf", data)]
        if provider == "Gemini":
            raw = _gemini_call(DOCUMENT_EXTRACTION_PROMPT, attachments=attachment, json_mode=True)
        else:
            used_gemini_ocr = True
            transcript = _gemini_call(DOCUMENT_OCR_PROMPT, attachments=attachment, json_mode=False)
            if not transcript.strip():
                raise ValueError("Could not read any text from this PDF.")
            prompt = f"{EXTRACTION_PROMPT}\n\nResume text (PDF transcript):\n{transcript}"
            raw = _groq_call(prompt, json_mode=True)
    else:
        raise ValueError("Unsupported resume file type.")

    if not raw.strip():
        raise RuntimeError("The model returned an empty response. Please try again.")

    result, structured = _parse_and_normalize(raw)
    elapsed = round(time.time() - started, 2)
    return {
        "provider": provider,
        "model": model,
        "filename": os.path.basename(filename or "resume"),
        "source_type": document["source_type"],
        "used_gemini_ocr": used_gemini_ocr,
        "elapsed_seconds": elapsed,
        "structured": structured,
        "result": result,
        "raw": "" if structured else raw,
        "markdown": result_to_markdown(result) if structured else raw,
    }


def get_config_status():
    return {
        "providers": list(PROVIDER_OPTIONS),
        "models": dict(MODEL_BY_PROVIDER),
        "gemini_key_set": bool(GEMINI_API_KEY),
        "groq_key_set": bool(GROQ_API_KEY),
        "supported_extensions": SUPPORTED_EXTENSIONS,
        "max_file_mb": MAX_FILE_MB,
    }


def friendly_error(exc):
    message = str(exc) or exc.__class__.__name__
    lowered = message.lower()
    if "resource_exhausted" in lowered or "quota" in lowered or "429" in lowered:
        return (
            "The Gemini API quota for this model is exhausted or rate-limited. "
            "Try the Groq provider or set a different GEMINI_MODEL in .env."
        )
    if "api key" in lowered or "unauthenticated" in lowered or "401" in lowered or "invalid_api_key" in lowered:
        return "The API key was rejected. Check GEMINI_API_KEY and GROQ_API_KEY in the .env file and restart the app."
    if "timed out" in lowered or "timeout" in lowered:
        return "The AI provider took too long to respond. Please try again or switch providers."
    if len(message) > 500:
        message = message[:500].rstrip() + "..."
    return message


if __name__ == "__main__":
    sample = (
        "Jane Doe\njane.doe@example.com | +1 555 0100 | github.com/janedoe\n"
        "Skills: Python, SQL, React, Docker\n"
        "Education: B.Sc. Computer Science, State University, 2020 - 2024\n"
        "Experience: Software Engineer Intern at Acme Corp (2023). Built Flask APIs and cut latency by 30%."
    )
    print(json.dumps(extract_resume("sample.txt", sample.encode(), "Groq"), indent=2))
